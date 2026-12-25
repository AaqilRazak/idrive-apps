// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/**
 * The app's one way to the engine computer (DME, diagnostic address 0x12):
 * UDS over the head unit's own diagnostic transport (InternalTasu), as BMW's
 * ts_diagnostic_service uses it; and the engine speed (CDS).
 *
 *   request  sendTasuRequest { sourceAddress 0xF2, targetAddress, serviceID,
 *            subroutineID 0, udsDataLength, udsData (the bytes after the
 *            service id), deadlockTime 0 }
 *   reply    broadcast sendTasuResponse { udsResponse, errorCode }: a 9-byte
 *            header ([2] 0x7F = the transport refused, code in [4]; [6] = the
 *            ECU that answered), the UDS reply from [9] on. 7F <sid> 78 = the
 *            answer comes later. Every app gets every ECU's replies, so only
 *            one that echoes the request counts.
 *
 * ALLOWED is every request this app can send, byte for byte: MHD+'s own
 * controls (2F 01 map, 2F 02 exhaust flap, 2F 03 max cooling), MHD's
 * identity, and reads. BMW's exhaust flap job (2F 60FD), which has to be
 * repeated to hold and fights MHD's setting, is not among them.
 *
 * The transport and the reply frame: cauliflowermossgrape's idrive7-apps
 * (kit/runtime/diag.js, MIT); reaching the native proxy under the SDK's
 * typed one: grabandrey's idrive-apps (someip_link.js, MIT).
 */
'use strict';

const EventEmitter = require('events');

const TASU = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
const TASU_INSTANCE = 'SystemFunctionsInternalTasuInst1';
const CDS = 'de.bmw.infotainment.vehicle.CDS';
const DME = 0x12, TESTER = 0xF2;
const NATIVE_MS = 12000, RETRY_MS = 30000, PENDING_MS = 10000;
/* The transport turns requests away while busy with others'. Short steps (0.1 s, 0.2 s, ... 1.2 s: 8 s in all) find a gap
 * where 1, 2, 3 and 4 s met a busy moment each time (Paget96-Garage's finding on a 330i, 2026-12-23). */
const BUSY_RETRIES = 12, BUSY_STEP_MS = 100;

const ALLOWED = [
    /^2F010[0-3]$/,                                 // engine map 1..4
    /^2F020[0-2]$/,                                 // exhaust flap: stock, open, closed
    /^2F030[01]$/,                                  // max cooling off, on
    /^2F044D4844$/,                                 // "MHD": an MHD flash answers with its version
    /^22F101$/,                                     // the DME's software list
    /^2324B00060(E5|FD)0001$/,                      // read the flap byte, the map byte
    /^2C03F301$/,                                   // forget our read identifier F301
    /^2C02F30114B00060E501B00060FD01$/,             // define F301 = the same two bytes
    /^22F301$/,                                     // read it
];

const hex = (b) => b.map((x) => (x < 16 ? '0' : '') + x.toString(16).toUpperCase()).join('');

function toBytes(b) {
    if (!b) return [];
    if (Buffer.isBuffer(b) || b instanceof Uint8Array || Array.isArray(b)) return Array.prototype.slice.call(b);
    if (b.data) return toBytes(b.data);
    return typeof b === 'object' && typeof b.length === 'number' ? Array.prototype.slice.call(b) : [];
}

/* The reply's bytes that must match the request, after the service id. */
function answers(sid, data, uds) {
    if (uds[0] === 0x7F) return uds[1] === sid;
    if (uds[0] !== sid + 0x40) return false;
    if (sid === 0x23) return uds.length === 2;                    // 63 <byte>: names no address
    const echo = sid === 0x2C ? data.slice(0, 1) : data;          // 2F, 22: all of it
    return echo.every((b, i) => uds[i + 1] === b);
}

/* The SDK's native binding takes one call at a time, each from a fresh tick
 * (knowledge/idrive-app-ui.md, Gotchas). A call that never answers gives up
 * its place after NATIVE_MS. */
let queue = Promise.resolve();
function native(fn) {
    const run = () => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no answer from the head unit')), NATIVE_MS);
        const end = (how) => (v) => { clearTimeout(timer); how(v); };
        setImmediate(() => {
            try { Promise.resolve(fn()).then(end(resolve), end(reject)); } catch (e) { end(reject)(e); }
        });
    });
    const p = queue.then(run);
    queue = p.catch(() => undefined);
    return p;
}

const under = (p, method) => [p._someIpProxy, p._proxy, p.proxy, p].find((c) => c && typeof c[method] === 'function');

/* sendTasuRequest's result: the transport's verdict as text */
function verdict(r) {
    if (r === undefined || r === null) return 'NO_ERROR';
    if (typeof r !== 'object') return String(r);
    const v = r.TasuErrorEnum !== undefined ? r.TasuErrorEnum
        : Object.keys(r).map((k) => r[k]).find((x) => typeof x === 'string' || typeof x === 'number');
    return v === undefined ? 'NO_ERROR' : String(v);
}
const TAKEN = ['NO_ERROR', 'REQUEST_PENDING', '0', '1'];

class DmeLink extends EventEmitter {
    /* builders: oap-sdk/src/someip/someipBuilders. 'change' when up changes. */
    constructor(builders, log, opts) {
        super();
        this.builders = builders;
        this.log = log;
        this.busyMs = (opts && opts.busyMs) || BUSY_STEP_MS;
        this.up = false;
        this.failed = false;                // the diagnostic interface could not be set up (tried again)
        this._tasu = null;
        this._cds = null;
        this._waiting = null;               // the one request in flight: fn(uds)
        this._chain = Promise.resolve();
        this._timers = [];
        this._stopped = false;
    }

    open() {
        this._openTasu();
        this._build(CDS, '1').then((p) => { this._cds = p; })
            .catch((err) => this.log.warn('engine speed unavailable: ' + (err && err.message)));
    }

    stop() {
        this._stopped = true;
        this._timers.forEach((t) => clearTimeout(t));
    }

    _later(fn, ms) { if (!this._stopped) this._timers.push(setTimeout(fn, ms)); }

    _build(iface, instance) {
        return native(() => this.builders.buildTypedProxy(iface, instance))
            .then((p) => native(() => p.init()).then(() => p));
    }

    _openTasu() {
        let proxy = null;
        this._build(TASU, TASU_INSTANCE).then((p) => {
            proxy = p;
            const onFrame = (v) => { try { this._onFrame(v); } catch (e) { this.log.warn('reply: ' + e.message); } };
            const raw = [p._someIpProxy, p._proxy, p.proxy].find((c) => c && typeof c.subscribe === 'function');
            if (raw) return native(() => raw.subscribe({ name: 'sendTasuResponse', onReceive: onFrame }));
            if (!p.sendTasuResponse) throw new Error('no sendTasuResponse');
            return native(() => p.sendTasuResponse.subscribe(onFrame));
        }).then(() => {
            this._tasu = proxy;
            this._waitUp();
        }).catch((err) => {
            this.log.warn('diagnostic link: ' + (err && err.message) + '; trying again in ' + RETRY_MS / 1000 + ' s');
            this.failed = true;
            this.emit('change');
            this._later(() => this._openTasu(), RETRY_MS);
        });
    }

    _waitUp() {
        const ready = () => {
            this.up = true;
            this.failed = false;
            this.log.info('diagnostic link ready');
            this.emit('change');
        };
        if (typeof this._tasu.waitUntilAvailable !== 'function') { ready(); return; }
        Promise.resolve(this._tasu.waitUntilAvailable(15000)).then(ready, () => this._later(() => this._waitUp(), 1000));
    }

    _onFrame(v) {
        const err = v && v.errorCode;
        if (err !== undefined && err !== null && err !== 'NO_ERROR' && err !== 0) return;
        const b = toBytes(v && (v.udsResponse !== undefined ? v.udsResponse : v));
        if (b.length < 10 || b[2] === 0x7F || b[6] !== DME) return;
        if (this._waiting) this._waiting(b.slice(9));
    }

    _call(params) {
        const raw = under(this._tasu, 'callMethod');
        return raw ? native(() => raw.callMethod('sendTasuRequest', params, 8000))
            : native(() => this._tasu.sendTasuRequest(params));
    }

    /* One request to the DME. Resolves with its reply's bytes (positive, or
     * 7F <sid> <code>), or null: no answer in timeoutMs. Rejects when the
     * transport did not take it, or it is not in ALLOWED. It goes out once:
     * only one the transport turned away as busy, so never sent, is offered
     * again. */
    request(sid, data, timeoutMs) {
        const bytes = [sid].concat(data);
        if (!ALLOWED.some((re) => re.test(hex(bytes)))) return Promise.reject(new Error('not a request of this app: ' + hex(bytes)));
        const p = this._chain.then(() => this._request(sid, data, timeoutMs || 1500));
        this._chain = p.catch(() => undefined);
        return p;
    }

    async _request(sid, data, timeoutMs) {
        if (!this.up) throw new Error('no diagnostic link');
        let timer = null, finish = null, settled = false;
        const reply = new Promise((resolve) => {
            finish = (v) => { if (settled) return; settled = true; clearTimeout(timer); this._waiting = null; resolve(v); };
        });
        this._waiting = (uds) => {
            if (!answers(sid, data, uds)) return;
            if (uds[0] === 0x7F && uds[2] === 0x78) {
                clearTimeout(timer);
                timer = setTimeout(() => finish(null), PENDING_MS);
                return;
            }
            finish(uds);
        };
        try {
            for (let attempt = 0; ; attempt++) {
                const said = verdict(await this._call({ sourceAddress: TESTER, targetAddress: DME, serviceID: sid, subroutineID: 0,
                    udsDataLength: data.length, udsData: Buffer.from(data), deadlockTime: 0 }));
                if (TAKEN.indexOf(said) >= 0) break;
                if (!/TEMPORARILY_NOT_ACCEPTED|BUSY/i.test(said) || attempt >= BUSY_RETRIES || this._stopped) {
                    throw new Error('the diagnostic transport refused: ' + said);
                }
                await new Promise((resolve) => setTimeout(resolve, this.busyMs * (attempt + 1)));
            }
        } catch (err) {
            finish(null);
            throw err;
        }
        if (!settled && !timer) timer = setTimeout(() => finish(null), timeoutMs);
        return reply;
    }

    /* The engine speed now, or null: not known. */
    rpm() {
        if (!this._cds) return Promise.resolve(null);
        return native(() => this._cds.statusEngineSpeed2.getValue()).then((v) => {
            const raw = v && v.actualValueRPMEngineCrankshaft;
            return typeof raw === 'number' && raw >= 0 && raw < 65535 ? raw * 0.25 : null;
        }, () => null);
    }
}

module.exports = { DmeLink, ALLOWED, hex };
