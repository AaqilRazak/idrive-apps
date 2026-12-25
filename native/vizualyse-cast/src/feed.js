// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* hook111's H.264 on its way into ffmpeg (the performance mode, 0.4.8), so
 * that each picture is decoded when it comes.
 *
 * The stream is Annex-B with nothing after a picture, so ffmpeg knew one was
 * whole only once the next had begun: every picture waited for the one after
 * it, by however long that took. This listens where ffmpeg did (one
 * connection, as its listen=1) and passes the bytes on to ffmpeg's stdin,
 * and once nothing has come for idleMs, an access unit delimiter (NAL type
 * 9), which ends the picture there and then and says nothing else.
 *
 * hook111 hands a picture over in one write, so a pause is a picture's end.
 * Were one in the middle of a picture (a starved head unit), the delimiter
 * would cut it, so what comes after a delimiter is checked: it must begin a
 * picture. When it does not, 'cut' is emitted and the connection closed:
 * hook111 connects again and asks the phone for a keyframe.
 *
 * Events: 'cut'. When the connection ends, ffmpeg's stdin does. */
'use strict';
const net = require('net');
const EventEmitter = require('events');

const AUD = Buffer.from([0, 0, 0, 1, 9, 0xf0]);
const RETRY_MS = 200;   /* the port still held by the run before */

/* Whether b, the first bytes after a delimiter, begins a picture: a start
 * code, then a NAL that opens one (a slice only when it is a picture's
 * first: first_mb_in_slice 0, its first bit 1). */
function begins(b) {
    if (b.length < 6) return true;   /* too little to tell */
    if (b[0] !== 0 || b[1] !== 0 || b[2] !== 0 || b[3] !== 1) return false;
    const type = b[4] & 0x1f;
    return type === 1 || type === 5 ? (b[5] & 0x80) !== 0 : type >= 6 && type <= 9;
}

class Feed extends EventEmitter {
    /* out: ffmpeg's stdin */
    constructor(port, out, idleMs, log) {
        super();
        this.port = port;
        this.out = out;
        this.idleMs = idleMs;
        this.log = log || (() => {});
        this.sock = null;
        this.timer = null;
        this.retry = null;
        this.marked = false;   /* a delimiter was the last thing sent */
        this.closed = false;
        this.marks = 0;
        out.on('error', () => { /* ffmpeg has gone: its exit follows */ });
        out.on('drain', () => { if (!this.closed && this.sock && this.sock.isPaused()) { this.sock.resume(); this._arm(); } });
        this._listen();
    }

    _listen() {
        const srv = net.createServer((s) => this._take(s));
        this.srv = srv;
        srv.on('error', (e) => {
            if (this.closed) return;
            if (e.code !== 'EADDRINUSE') this.log('feed: ' + e.message);
            this.retry = setTimeout(() => { if (!this.closed) this._listen(); }, RETRY_MS);
        });
        srv.listen(this.port, '127.0.0.1');
    }

    _take(s) {
        if (this.sock || this.closed) { s.destroy(); return; }
        this.sock = s;
        this.srv.close();
        s.on('error', () => { /* 'close' follows */ });
        s.on('data', (d) => this._data(d));
        s.on('close', () => this.close());
    }

    _data(d) {
        if (this.closed) return;
        clearTimeout(this.timer);
        if (this.marked) {
            this.marked = false;
            if (!begins(d)) {
                this.log('feed: a picture came in parts more than ' + this.idleMs + ' ms apart; connecting again');
                this.emit('cut');
                this.close();
                return;
            }
        }
        /* ffmpeg behind: the hook waits as it did with ffmpeg's own socket,
         * and a pause that is ours is not taken for a picture's end */
        if (this.out.write(d)) this._arm();
        else this.sock.pause();
    }

    _arm() {
        clearTimeout(this.timer);
        if (this.idleMs) this.timer = setTimeout(() => this._mark(), this.idleMs);
    }

    _mark() {
        if (this.closed) return;
        this.marked = true;
        this.marks++;
        this.out.write(AUD);
    }

    close() {
        if (this.closed) return;
        this.closed = true;
        clearTimeout(this.timer);
        clearTimeout(this.retry);
        try { this.srv.close(); } catch (e) { /* not listening */ }
        if (this.sock) this.sock.destroy();
        try { this.out.end(); } catch (e) { /* gone */ }
    }
}

module.exports = { Feed, begins, AUD };
