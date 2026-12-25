// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/**
 * MHD+'s settings in the engine computer: the exhaust flap, the engine map,
 * max cooling. They live in the DME, not in this app: one press sends one
 * command, the DME echoes it and MHD+ carries it out from then on, driving
 * included (confirmed for the flap by a G80's owner, IterioDev/car-apps
 * issue 3). Nothing is ever sent again by itself.
 *
 *   map          2F 01 <map - 1>            -> 6F 01 <map - 1>
 *   flap         2F 02 0 stock | 1 open | 2 closed  -> 6F 02 <same>
 *   max cooling  2F 03 1 on | 0 off         -> 6F 03 <same>
 *   MHD here?    2F 04 "MHD"                -> 6F 04 "MHD" <version>
 *
 * Flap and map are read back from the DME's memory, on software 5C64 and
 * 5D55 only (elsewhere those addresses hold something else): one byte each
 * with 23 24 <address> 00 01, or, where the DME refuses 23, through an
 * identifier of our own (2C 02 F3 01 ..., 22 F3 01). Max cooling has no
 * known read-back: what it shows is what the DME took from here.
 *
 * Commands and addresses: a1-mapping's captures and cauliflowermossgrape's
 * idrive7-apps (apps/live_adjustments, MIT).
 */
'use strict';

const EventEmitter = require('events');
const { hex } = require('./dme_link.js');

const FN = { map: 0x01, flap: 0x02, cooling: 0x03 };
const COUNT = { map: 4, flap: 3, cooling: 2 };
const ADDRESS = { flap: [0xB0, 0x00, 0x60, 0xE5], map: [0xB0, 0x00, 0x60, 0xFD] };
const ROMS = ['0800005C64', '0800005D55'];
const NOT_NOW = [0x21, 0x22];           // busy, conditions not correct
const MIN_RPM = 500;
const TIMES = {
    poll: 5000,                         // between two reads while the page shows
    backoff: [5000, 10000, 20000, 40000, 60000],
    settle: 1000,                       // from the DME's echo to the read-back
    idle: 10 * 60000,                   // no press for this long: no more reads
    note: 15000,                        // how long a result stays in the status row
    engine: 30000,                      // engine checks while max cooling is on
};
const ENGINE_OFF_CHECKS = 6;            // that many in a row without the engine: max cooling is no longer known

class UserError extends Error {}

class MhdDme extends EventEmitter {
    /* link: DmeLink. last: { flap, map } set here before (null: never);
     * saveLast(last). 'change' whenever anything below does. */
    constructor(link, log, opts) {
        super();
        const o = opts || {};
        this.link = link;
        this.log = log;
        this.times = Object.assign({}, TIMES, o.times);
        this.last = Object.assign({ flap: null, map: null }, o.last);
        this._saveLast = o.saveLast || (() => undefined);
        /* value null: not known. from: 'dme' read now, 'old' read earlier,
         * 'set' the DME took it from here, 'last' set here in an earlier run */
        this.flap = { value: null, from: null };
        this.map = { value: null, from: null };
        this.cooling = { value: null, from: null };
        this.busy = null;                   // { kind, value } being set
        this.note = null;                   // { text, bad } a result
        this.silent = false;                // the DME does not answer
        this._ask();
        this._shown = false;
        this._timer = null;
        this._noteTimer = null;
        this._engineTimer = null;
        this._missed = 0;
        this._touched = 0;
        this._chain = Promise.resolve();
        link.on('change', () => { if (this._shown && link.up) this._soon(0); this.emit('change'); });
    }

    /* Everything about its software is asked again (it may have been flashed). */
    _ask() {
        this.mhd = null;                    // it identified itself as MHD; false: it refused
        this.readable = null;               // its software is one of ROMS; false: no
        this._how = '23';
        this._defined = false;
        this._listMisses = 0;
    }

    show() {
        if (this._shown) return;
        this._shown = true;
        this._ask();
        /* since then the steering wheel's MHD menu may have changed them */
        ['flap', 'map'].forEach((k) => {
            if (this[k].from === 'dme') this[k] = { value: this[k].value, from: 'old' };
            if (this[k].from === 'set') this[k] = { value: this[k].value, from: 'last' };
        });
        this._missed = 0;
        this._touched = Date.now();
        this._soon(0);
        this.emit('change');
    }

    hide() {
        this._shown = false;
        clearTimeout(this._timer);
    }

    stop() {
        this.hide();
        clearTimeout(this._noteTimer);
        clearTimeout(this._engineTimer);
    }

    /* ---- reading ---- */
    _soon(ms) {
        clearTimeout(this._timer);
        if (!this._shown) return;
        this._timer = setTimeout(() => this._cycle(), ms);
    }

    _cycle() {
        if (!this._shown || !this.link.up) return;
        if (Date.now() - this._touched > this.times.idle) { this.log.info('nobody pressed anything for a while: no more reads'); return; }
        this._run(() => this._read()).then((answered) => {
            this._missed = answered ? 0 : this._missed + 1;
            if (!this._pending()) return;
            this._soon(answered ? this.times.poll : this.times.backoff[Math.min(this._missed, this.times.backoff.length) - 1]);
        });
    }

    /* there is something left to ask */
    _pending() { return this.mhd === null || this.readable !== false; }

    _run(fn) {
        const p = this._chain.then(fn).catch((err) => {
            this.log.warn('engine computer: ' + (err && err.message));
            return false;
        });
        this._chain = p.then((v) => { this.emit('change'); return v; });
        return this._chain;
    }

    /* true: the DME answered */
    async _read() {
        if (this.mhd === null) {
            const r = await this.link.request(0x2F, [0x04, 0x4D, 0x48, 0x44]);
            if (!r) return this._noAnswer();
            this.silent = false;
            if (r[0] === 0x6F) {
                this.mhd = true;
                this.log.info('MHD answers: ' + hex(r.slice(2)));
            } else if (NOT_NOW.indexOf(r[2]) < 0) {
                this.mhd = false;
                this.log.info('no MHD identity (7F 2F ' + hex([r[2]]) + ')');
            }
        }
        if (this.readable === null) {
            const r = await this.link.request(0x22, [0xF1, 0x01]);
            if (r && r[0] === 0x62) {
                const list = hex(r);
                this.readable = ROMS.some((id) => list.indexOf(id) >= 0);
                this.log.info('flap and map ' + (this.readable ? 'can be read' : 'cannot be read: other DME software than 5C64 / 5D55'));
            } else if (++this._listMisses >= 3) {
                this.readable = false;
            } else {
                return !!r;
            }
            if (this.readable === false) this._showLast();
        }
        if (!this.readable) return true;
        const v = this._how === '23' ? await this._read23() : null;
        const got = v || (this._how === '2C' ? await this._read2C() : null);
        if (!got) return this.readable === false ? true : this._noAnswer();
        this.silent = false;
        ['flap', 'map'].forEach((k, i) => {
            const ok = got[i] < COUNT[k];
            if (!ok) this.log.warn(k + ' reads ' + got[i] + ': not a value this app knows');
            this[k] = ok ? { value: got[i], from: 'dme' } : { value: null, from: null };
        });
        return true;
    }

    _noAnswer() {
        this.silent = true;
        ['flap', 'map'].forEach((k) => { if (this[k].from === 'dme') this[k] = { value: this[k].value, from: 'old' }; });
        return false;
    }

    /* [flap, map] or null */
    async _read23() {
        const out = [];
        for (const k of ['flap', 'map']) {
            const r = await this.link.request(0x23, [0x24].concat(ADDRESS[k], [0x00, 0x01]));
            if (!r) return null;
            if (r[0] === 0x7F) {
                if (NOT_NOW.indexOf(r[2]) < 0) {
                    this.log.info('the DME refuses 23 (' + hex([r[2]]) + '): reading through an identifier of our own');
                    this._how = '2C';
                }
                return null;
            }
            out.push(r[1]);
        }
        return out;
    }

    async _read2C() {
        for (let attempt = 0; attempt < 2; attempt++) {
            if (!this._defined) {
                await this.link.request(0x2C, [0x03, 0xF3, 0x01]);       // refused when there is none: fine
                const d = await this.link.request(0x2C, [0x02, 0xF3, 0x01, 0x14].concat(ADDRESS.flap, [0x01], ADDRESS.map, [0x01]));
                if (!d) return null;
                if (d[0] === 0x7F) {
                    if (NOT_NOW.indexOf(d[2]) < 0) {
                        this.log.info('the DME refuses 2C too (' + hex([d[2]]) + '): flap and map are not read');
                        this.readable = false;
                        this._showLast();
                    }
                    return null;
                }
                this._defined = true;
            }
            const r = await this.link.request(0x22, [0xF3, 0x01]);
            if (r && r[0] === 0x62 && r.length === 5) return [r[3], r[4]];
            if (!r || NOT_NOW.indexOf(r[2]) >= 0) return null;
            this._defined = false;                                       // forgotten since the last ignition
        }
        return null;
    }

    /* what this app set last, where the DME can't be read */
    _showLast() {
        ['flap', 'map'].forEach((k) => {
            if (this[k].from === 'set') return;
            this[k] = this.last[k] === null ? { value: null, from: null } : { value: this.last[k], from: 'last' };
        });
    }

    /* ---- setting: one press, one command ---- */
    /* kind 'flap' | 'map' | 'cooling', value as sent. Resolves true: set. */
    set(kind, value) {
        if (this.busy) return Promise.resolve(false);
        if (!(kind in FN) || !Number.isInteger(value) || value < 0 || value >= COUNT[kind]) return Promise.resolve(false);
        this._touched = Date.now();
        this.busy = { kind: kind, value: value };
        this._say(null);
        return this._run(() => this._set(kind, value).then((r) => {
            this.busy = null;
            this._say(r);
            return !r.bad;
        }, (err) => {
            this.busy = null;
            this._say({ bad: true, text: err instanceof UserError ? err.message : 'Not sent: ' + (err && err.message) });
            this.log.warn(kind + ' ' + value + ': ' + (err && err.message));
            return false;
        })).then((ok) => { this._soon(this.times.poll); return ok; });
    }

    async _set(kind, value) {
        if (!this.link.up) throw new UserError('Not sent: no link to the engine computer yet. Try again in a moment.');
        if (kind === 'cooling' && value === 1) {
            const rpm = await this.link.rpm();
            if (!(rpm > MIN_RPM)) throw new UserError('Not sent: max cooling turns on only with the engine running.');
        }
        this.log.info('set ' + kind + ' ' + value);
        const r = await this.link.request(0x2F, [FN[kind], value], 3000);
        this.silent = !r;
        if (r && r[0] === 0x7F) {
            const code = hex([r[2]]);
            this.log.warn('refused: 7F 2F ' + code);
            return { bad: true, text: NOT_NOW.indexOf(r[2]) >= 0 ? 'The engine computer says not now (code ' + code + '). Try again.'
                : 'The engine computer refused it (code ' + code + '). Is MHD+ flashed?' };
        }
        if (kind === 'cooling') {
            if (!r) return { bad: true, text: 'No answer from the engine computer. Is the ignition on?' };
            this.cooling = { value: value, from: 'set' };
            this._watchEngine();
            return { text: 'Max cooling is ' + (value ? 'on.' : 'off.') };
        }
        if (r) {
            this[kind] = { value: value, from: 'set' };
            this.last[kind] = value;
            this._saveLast(this.last);
            this.emit('change');
        }
        /* read back: what the DME says it is, counts */
        if (r) await new Promise((resolve) => setTimeout(resolve, this.times.settle));
        const read = await this._read().catch(() => false);
        const now = this[kind];
        const what = kind === 'flap' ? 'Exhaust flap' : 'Engine map';
        if (read && now.from === 'dme') {
            if (now.value === value) return { text: what + ' set, and read back from the engine computer.' };
            return { bad: true, text: r ? 'The engine computer took it but reports another setting.' : 'It did not change. Try again.' };
        }
        return r ? { text: what + ' set. The engine computer confirmed it.' }
            : { bad: true, text: 'No answer from the engine computer. Is the ignition on?' };
    }

    /* Max cooling is on only as long as the engine is: with the engine gone
     * for a while (longer than a stop at a light), it is no longer known.
     * This asks the head unit for the engine speed, not the DME. */
    _watchEngine() {
        clearTimeout(this._engineTimer);
        let off = 0;
        const look = () => {
            if (this.cooling.value !== 1) return;
            this.link.rpm().then((rpm) => {
                off = rpm > MIN_RPM ? 0 : off + 1;
                if (off < ENGINE_OFF_CHECKS) { this._engineTimer = setTimeout(look, this.times.engine); return; }
                this.cooling = { value: null, from: null };
                this.emit('change');
            });
        };
        if (this.cooling.value === 1) this._engineTimer = setTimeout(look, this.times.engine);
    }

    _say(note) {
        clearTimeout(this._noteTimer);
        this.note = note;
        if (note) this._noteTimer = setTimeout(() => { this.note = null; this.emit('change'); }, this.times.note);
        this.emit('change');
    }

    /* statusText() is about something wrong */
    trouble() {
        if (this.busy) return false;
        return this.note ? !!this.note.bad : (!this.link.up && this.link.failed) || (this.link.up && (this.silent || this.mhd === false));
    }

    statusText() {
        if (this.busy) {
            return this.busy.kind === 'flap' ? 'Setting the exhaust flap...' : this.busy.kind === 'map' ? 'Switching the engine map...'
                : 'Turning max cooling ' + (this.busy.value ? 'on...' : 'off...');
        }
        if (this.note) return this.note.text;
        if (!this.link.up) return this.link.failed ? 'No diagnostic link on this head unit. Trying again...' : 'Connecting to the engine computer...';
        if (this.silent) return 'The engine computer is not answering. Is the ignition on?';
        if (this.mhd === null) return 'Asking the engine computer...';
        if (this.mhd === false) return 'This engine computer does not say it runs MHD+.';
        if (this.readable === null) return 'MHD+ found. Reading its settings...';
        return this.readable ? 'MHD+ ready' : 'MHD+ ready. This software cannot be read back: shown is what was set here.';
    }
}

module.exports = { MhdDme, TIMES };
