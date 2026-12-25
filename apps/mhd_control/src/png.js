// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* An 8-bit RGBA PNG (the only kind art.js holds) -> { w, h, data: RGBA }. */
'use strict';

const zlib = require('zlib');

function decode(b) {
    let at = 8, w = 0, h = 0;
    const idat = [];
    while (at < b.length) {
        const len = b.readUInt32BE(at), type = b.toString('latin1', at + 4, at + 8), body = b.slice(at + 8, at + 8 + len);
        if (type === 'IHDR') {
            w = body.readUInt32BE(0); h = body.readUInt32BE(4);
            if (body[8] !== 8 || body[9] !== 6 || body[12]) throw new Error('not a plain RGBA PNG');
        } else if (type === 'IDAT') {
            idat.push(body);
        }
        at += len + 12;
    }
    const raw = zlib.inflateSync(Buffer.concat(idat)), n = w * 4, px = Buffer.alloc(n * h);
    for (let y = 0; y < h; y++) {
        const f = raw[y * (n + 1)], src = y * (n + 1) + 1, row = y * n;
        for (let i = 0; i < n; i++) {
            const a = i >= 4 ? px[row + i - 4] : 0, u = y ? px[row - n + i] : 0;
            let add = 0;
            if (f === 1) add = a;
            else if (f === 2) add = u;
            else if (f === 3) add = (a + u) >> 1;
            else if (f === 4) {
                const c = i >= 4 && y ? px[row - n + i - 4] : 0;
                const pa = Math.abs(u - c), pb = Math.abs(a - c), pc = Math.abs(a + u - 2 * c);
                add = pa <= pb && pa <= pc ? a : pb <= pc ? u : c;
            }
            px[row + i] = raw[src + i] + add;
        }
    }
    return { w: w, h: h, data: px };
}

module.exports = { decode };
