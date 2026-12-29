// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* The compact turn card's source: runs cast-turncard (turncard/main.cpp,
 * waze-on-cluster's route box reader and card, Robert Nisipeanu's) and reads
 * what it says on stdout:
 *
 *   "ready\n"                          it reads the navigation's route box
 *   "error <why>\n"                    it could not (then it ends)
 *   "card <compact> <w> <h>\n" + w*h*4 bytes of RGBA   a new manoeuvre's card
 *   "none\n"                           no manoeuvre
 *   "state <guiding> <provider> <nav_view> <hook> <screens> <phone> <stage>\n"
 *
 * Events: 'ready'; 'card' (w, h, rgba Buffer); 'none'; 'state' ({ guiding,
 * provider, navView, screens, phone (the card is the phone's own guidance),
 * messages (how many of the phone's came, '-' without its socket), stage
 * (how far it got on the car's network: { bus, kombi, box, boxSub, boxCount,
 * guide, guideSub }, numbers, null not known; null from an older reader) }); 'down' (why, stopped) once it has ended, ready or not
 * (stopped: by stop(), not a failure). One
 * process at a time; start() again after 'down'. Its stdin is held open:
 * closing it (stop(), or this process ending) ends it. */
'use strict';
const { spawn } = require('child_process');
const EventEmitter = require('events');

const MAX_LINE = 512;
const MAX_CARD = 1088 * 480 * 4;

const STAGE = ['bus', 'kombi', 'box', 'boxSub', 'boxCount', 'guide', 'guideSub'];
function stageOf(w) {
    if (w.length < STAGE.length) return null;
    const out = {};
    STAGE.forEach((k, i) => { out[k] = /^\d+$/.test(w[i]) ? Number(w[i]) : null; });
    return out;
}

class TurnCard extends EventEmitter {
    constructor(bin, log) {
        super();
        this.bin = bin;
        this.log = log || (() => {});
        this.proc = null;
        this.ready = false;
        this.buf = Buffer.alloc(0);
        this.need = null;   /* { w, h, bytes } while a card's pixels are due */
        this.why = null;
        this.stopped = false;
        this.notes = [];
    }

    running() { return !!this.proc; }

    start(args) {
        if (this.proc) return;
        this.ready = false;
        this.buf = Buffer.alloc(0);
        this.need = null;
        this.why = null;
        this.stopped = false;
        this.notes = [];
        let proc;
        try {
            proc = spawn(this.bin, args || ['--compact'], { stdio: ['pipe', 'pipe', 'pipe'] });
        } catch (e) {
            this._down('cannot start (' + (e.code || e.message) + ')');
            return;
        }
        this.proc = proc;
        proc.stdin.on('error', () => { /* it has gone: its exit follows */ });
        proc.stdout.on('data', (d) => { if (this.proc === proc) this._data(d); });
        proc.stderr.on('data', (d) => String(d).split('\n').forEach((l) => { if (l.trim()) this._note(l.trim()); }));
        proc.on('error', (e) => {
            if (this.proc !== proc) return;
            this.why = this.why || e.message;
            /* it never started (no binary, not executable): no exit follows */
            if (proc.pid === undefined) {
                this.proc = null;
                this.ready = false;
                this._down('cannot start (' + (e.code || e.message) + ')');
            }
        });
        proc.on('exit', (code, sig) => {
            if (this.proc !== proc) return;
            this.proc = null;
            this.ready = false;
            this._down(this.why || 'ended (' + (sig || code) + ')');
        });
    }

    stop() {
        const proc = this.proc;
        if (!proc) return;
        this.stopped = true;
        this.why = this.why || 'stopped';
        try { proc.stdin.end(); } catch (e) { /* gone */ }
        /* it ends when its stdin closes; a stuck one is killed */
        setTimeout(() => { try { proc.kill('SIGKILL'); } catch (e) { /* gone */ } }, 2000).unref();
    }

    /* The reader's own lines (it never names a road), the last few kept for
     * the phone page; vsomeip's go to the log only. */
    _note(l) {
        this.log('turncard: ' + l);
        const m = /^[A-Z] \S+: (.*)$/.exec(l) || /^\S+ \S+ \[(?:warning|error)\] (.*)$/.exec(l);
        if (!m) return;
        this.notes.push(m[1].slice(0, 160));
        if (this.notes.length > 12) this.notes.shift();
    }

    _down(why) {
        this.why = why;
        this.emit('down', why, this.stopped);
    }

    _data(d) {
        this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
        for (;;) {
            if (this.need) {
                if (this.buf.length < this.need.bytes) return;
                const px = Buffer.from(this.buf.slice(0, this.need.bytes));
                this.buf = this.buf.slice(this.need.bytes);
                const n = this.need;
                this.need = null;
                this.emit('card', n.w, n.h, px);
                continue;
            }
            const nl = this.buf.indexOf(10);
            if (nl < 0) {
                if (this.buf.length > MAX_LINE) this._garbled('a line past ' + MAX_LINE + ' bytes');
                return;
            }
            const line = this.buf.slice(0, nl).toString('utf8');
            this.buf = this.buf.slice(nl + 1);
            this._line(line);
            if (!this.proc) return;
        }
    }

    _line(line) {
        const w = line.split(' ');
        if (w[0] === 'ready') {
            this.ready = true;
            this.emit('ready');
        } else if (w[0] === 'error') {
            this.why = line.slice(6) || 'error';
        } else if (w[0] === 'none') {
            this.emit('none');
        } else if (w[0] === 'card' && w.length === 4) {
            const cw = Number(w[2]), ch = Number(w[3]);
            if (!(cw > 0 && ch > 0 && cw * ch * 4 <= MAX_CARD)) return this._garbled('a card of ' + w[2] + 'x' + w[3]);
            this.need = { w: cw, h: ch, bytes: cw * ch * 4 };
        } else if (w[0] === 'state' && w.length >= 4) {
            this.emit('state', { guiding: Number(w[1]), provider: Number(w[2]), navView: Number(w[3]), screens: Number(w[5]) || 0, phone: w[4] === '1', messages: w[6] === undefined ? '-' : w[6], stage: stageOf(w.slice(7)) });
        } else {
            this._garbled('"' + line.slice(0, 60) + '"');
        }
    }

    /* A stream it can't follow: stop the process (it is started again later). */
    _garbled(what) {
        this.log('turncard: garbled output (' + what + '): stopping it');
        this.why = 'garbled output';
        const proc = this.proc;
        if (proc) try { proc.kill('SIGKILL'); } catch (e) { /* gone */ }
    }
}

module.exports = { TurnCard };
