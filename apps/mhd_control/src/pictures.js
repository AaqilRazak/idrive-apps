// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/**
 * The page's picture: the engine computer with its map, the cooling fan and
 * the exhaust with its flap, side by side, each in the state it has now.
 * Put together from the drawn tiles (tiles.js, made by tools/draw.js) and
 * written as a PNG, which is what an iDrive 7 page can show.
 */
'use strict';

const zlib = require('zlib');
const { HEIGHT, TILES } = require('./tiles.js');

const CRC = (() => {
    const t = [];
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();

function chunk(type, data) {
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4);
    let c = 0xffffffff;
    for (let i = 0; i < td.length; i++) c = CRC[(c ^ td[i]) & 0xff] ^ (c >>> 8);
    len.writeUInt32BE(data.length, 0);
    crc.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0);
    return Buffer.concat([len, td, crc]);
}

/* A PNG of w x h RGBA pixels. */
function png(w, h, rgba) {
    const raw = Buffer.alloc(h * (w * 4 + 1)), ihdr = Buffer.alloc(13);
    for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/* map 0..3, cooling 0 | 1, flap 0..2; null: not known */
function tilesFor(s) {
    return ['ecu_' + (s.map === null ? 'none' : s.map + 1),
        'fan_' + (s.cooling === 1 ? 'on' : 'off'),
        'exhaust_' + (s.flap === null ? 'none' : ['stock', 'open', 'closed'][s.flap])];
}

function picture(names) {
    const parts = names.map((n) => ({ w: TILES[n].w, px: zlib.inflateSync(Buffer.from(TILES[n].z, 'base64')) }));
    const width = parts.reduce((sum, p) => sum + p.w, 0);
    const rgba = Buffer.alloc(width * HEIGHT * 4);
    let x = 0;
    parts.forEach((p) => {
        for (let y = 0; y < HEIGHT; y++) p.px.copy(rgba, (y * width + x) * 4, y * p.w * 4, (y + 1) * p.w * 4);
        x += p.w;
    });
    return png(width, HEIGHT, rgba);
}

module.exports = { picture, tilesFor, png };
