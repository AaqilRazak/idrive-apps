// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* mgu-render for the tests: its socket and messages (mgu-store,
 * native/mgu-render/PROTOCOL.md), what an app sent, and touches and the
 * controller back. */
'use strict';
const net = require('net');

const X = { MODE: 0x4d520001, GRAB: 0x4d520002, READY: 0x4d520101, CCU: 0x4d520103 };

class FakeRenderer {
    /* o: { modes: 3 (1 layer, 2 embed), controller: false } */
    constructor(file, o) {
        Object.assign(this, { file, modes: 3, controller: false }, o);
        this.reset();
    }
    reset() { Object.assign(this, { sock: null, mode: null, place: null, shown: false, claims: 0, grab: 0, frames: 0, last: null, pictures: new Set(), atlases: new Set(), heard: 0 }); }
    listen() {
        this.server = net.createServer((s) => {
            this.reset();
            this.sock = s;
            let buf = Buffer.alloc(0);
            s.on('error', () => undefined);
            s.on('data', (d) => {
                buf = Buffer.concat([buf, d]);
                while (buf.length >= 8 && buf.length >= 8 + buf.readUInt32LE(4)) {
                    const len = buf.readUInt32LE(4);
                    this._message(buf.readUInt32LE(0), buf.slice(8, 8 + len));
                    buf = buf.slice(8 + len);
                }
            });
        });
        return new Promise((resolve) => this.server.listen(this.file, resolve));
    }
    stop() { if (this.sock) this.sock.destroy(); return new Promise((resolve) => this.server.close(resolve)); }
    send(type, p) { const h = Buffer.alloc(8); h.writeUInt32LE(type, 0); h.writeUInt32LE(p.length, 4); this.sock.write(Buffer.concat([h, p])); }
    _message(type, p) {
        this.heard = Date.now();
        if (type === 1) {
            const r = Buffer.alloc(52);
            [1, this.modes, 1 | (this.controller ? 2 : 0) | 8 | 512, 104, 88, 1796, 632, 100, 82, 1820, 638, 2048, 60000].forEach((v, i) => r.writeInt32LE(v, i * 4));
            this.send(X.READY, r);
            const q = Buffer.alloc(16); [4, 1920, 720, 1].forEach((v, i) => q.writeUInt32LE(v, i * 4)); this.send(101, q);
        } else if (type === X.MODE) this.mode = p.readUInt32LE(0);
        else if (type === X.GRAB) this.grab = p.readUInt32LE(0);
        else if (type === 2) this.place = { x: p.readInt32LE(0), y: p.readInt32LE(4), w: p.readInt32LE(8), h: p.readInt32LE(12), scale: p.readFloatLE(16) };
        else if (type === 3) this.shown = !!p.readUInt32LE(0);
        else if (type === 9) this.claims = p.readUInt32LE(0);
        else if (type === 10) this.pictures.add(p.readUInt32LE(0));
        else if (type === 4 || type === 0x4d520008) this.atlases.add(p.readUInt32LE(0));
        else if (type === 7) {
            this.frames++;
            this.last = p;
            setTimeout(() => { if (this.sock && !this.sock.destroyed) this.send(102, Buffer.alloc(8)); }, 5);
        }
    }
    touch(phase, x, y) { const b = Buffer.alloc(12); b.writeUInt32LE(phase, 0); b.writeFloatLE(x, 4); b.writeFloatLE(y, 8); this.send(105, b); }
    tap(x, y) { this.touch(1, x, y); this.touch(3, x, y); }
    ccu(seq, knob, press, tilt) { const b = Buffer.alloc(8); b[0] = seq; b.writeUInt16BE(knob, 1); b[3] = press; b[4] = tilt; this.send(X.CCU, b); }
}

module.exports = { FakeRenderer };
