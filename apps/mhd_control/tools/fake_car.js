// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* A car for the tests: the SDK's typed proxies over a simulated engine
 * computer (an MHD+ one unless told otherwise) and the engine speed. */
'use strict';
const assert = require('assert');

const hex = (b) => Buffer.from(b).toString('hex').toUpperCase();

class FakeCar {
    constructor(o) {
        /* rom: 'known' | 'other' | 'refused'; read23: false = it refuses service 23 */
        Object.assign(this, { mhd: true, rom: 'known', read23: true, read2C: true, awake: true, rpm: 850, flap: 0, map: 0, cooling: 0,
            busy: 0, refuse: null, ignore: false, deaf: false, stray: null, pending: false, raw: true }, o);
        this.sent = [];             // every request that reached the DME, as hex
        this.defined = false;
        this.listeners = [];
        this.rpmReads = 0;
        this.builders = { buildTypedProxy: (iface, instance) => this._proxy(iface, instance) };
    }
    /* only the commands, not the reads and the MHD question */
    commands() { return this.sent.filter((s) => /^2F0[123]/.test(s)); }
    ignition() { this.defined = false; }

    _proxy(iface, instance) {
        if (iface === 'de.bmw.infotainment.vehicle.CDS') {
            assert.strictEqual(instance, '1');
            return Promise.resolve({ init: () => Promise.resolve(), statusEngineSpeed2: { getValue: () => {
                this.rpmReads++;
                return Promise.resolve({ actualValueRPMEngineCrankshaft: this.rpm === null ? 65535 : this.rpm * 4 });
            } } });
        }
        assert.strictEqual(iface, 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu');
        assert.strictEqual(instance, 'SystemFunctionsInternalTasuInst1');
        const call = (p) => this._request(p), subscribe = (fn) => { this.listeners.push(fn); return Promise.resolve(1); };
        const p = { init: () => Promise.resolve(), waitUntilAvailable: () => Promise.resolve() };
        if (this.raw) {
            p._someIpProxy = { callMethod: (name, params) => { assert.strictEqual(name, 'sendTasuRequest'); return call(params); },
                subscribe: (s) => { assert.strictEqual(s.name, 'sendTasuResponse'); return subscribe(s.onReceive); } };
        } else {
            p.sendTasuRequest = call;
            p.sendTasuResponse = { subscribe: subscribe };
        }
        return Promise.resolve(p);
    }

    _emit(ecu, uds) {
        const v = { errorCode: 'NO_ERROR', udsResponse: Buffer.from([0, 0, 0, 0, 0, 0, ecu, 0xF2, 0].concat(uds)) };
        this.listeners.forEach((fn) => fn(v));
    }

    _request(p) {
        assert.strictEqual(p.sourceAddress, 0xF2);
        assert.strictEqual(p.targetAddress, 0x12, 'the DME only');
        assert.strictEqual(p.udsDataLength, p.udsData.length);
        if (this.busy > 0) { this.busy--; return Promise.resolve({ TasuErrorEnum: 'APP_REQUEST_TEMPORARILY_NOT_ACCEPTED' }); }
        const req = [p.serviceID].concat(Array.from(p.udsData));
        this.sent.push(hex(req));
        setImmediate(() => {
            if (this.stray) this.stray.forEach(([ecu, uds]) => this._emit(ecu, uds));       // other apps' replies
            if (!this.awake) return;
            const r = this._answer(req, hex(req));
            if (r && this.pending) { this._emit(0x12, [0x7F, req[0], 0x78]); setTimeout(() => this._emit(0x12, r), 30); return; }
            if (r) this._emit(0x12, r);
        });
        return Promise.resolve({ TasuErrorEnum: 'NO_ERROR' });
    }

    _answer(req, h) {
        const no = (code) => [0x7F, req[0], code];
        if (req[0] === 0x2F) {
            if (!this.mhd) return no(0x13);
            if (h === '2F044D4844') return [0x6F, 0x04, 0x4D, 0x48, 0x44, 0x32, 0x01];
            if (this.refuse) return no(this.refuse);
            if (!this.ignore) this[['', 'map', 'flap', 'cooling'][req[1]]] = req[2];
            return this.deaf ? null : [0x6F, req[1], req[2]];
        }
        if (h === '22F101') {
            if (this.rom === 'refused') return no(0x31);
            return [0x62, 0xF1, 0x01].concat(Array.from(Buffer.from('00'.repeat(17) + (this.rom === 'known' ? '0800005C64010203' : '0800001234010203'), 'hex')));
        }
        if (req[0] === 0x23) return this.read23 ? [0x63, h.slice(10, 12) === 'E5' ? this.flap : this.map] : no(0x10);
        if (h === '2C03F301') { this.defined = false; return [0x6C, 0x03, 0xF3, 0x01]; }
        if (req[0] === 0x2C) { if (!this.read2C) return no(0x11); this.defined = true; return [0x6C, 0x02, 0xF3, 0x01]; }
        if (h === '22F301') return this.defined ? [0x62, 0xF3, 0x01, this.flap, this.map] : no(0x31);
        throw new Error('the DME was sent ' + h);
    }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function until(what, check, ms) {
    const deadline = Date.now() + (ms || 4000);
    return new Promise((resolve, reject) => {
        const poll = () => {
            if (check()) resolve();
            else if (Date.now() > deadline) reject(new Error('timed out waiting for ' + what));
            else setTimeout(poll, 5);
        };
        poll();
    });
}

module.exports = { FakeCar, sleep, until };
