// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* The cluster map inside another app's cluster theme (0.5.0). A theme that
 * draws the whole panel hides the map's own slot under it, and asks
 * cluster-render to host the map: a place on the panel and the part of the map
 * that goes there (PROTOCOL.md "Hosting from layers"). Cast then draws there
 * instead, with only that part of its picture, and goes back to the map's own
 * slot when the theme is gone. Pure.
 *
 *   place(host, rect, vw, vh)   rect: where the whole picture (vw x vh) is drawn
 *       on the map target; -> { crop, x, y, w, h, vw, vh } (crop in the picture's
 *       pixels), { hidden: true } (the host shows it nowhere), or null (not
 *       hosted, or the part misses the picture: its own slot)
 *   cut(atlas, vw, vh, crop, out)   that part of a 4:2:0 atlas (the Y plane, then
 *       each chroma row's U half and V half) as an atlas of its own
 *   racing(host)        the theme says its rev pointer races: it needs the way to
 *       the display more than the map does
 *   new Flow()          when a picture may go (0.5.1), below */
'use strict';

const num = (v) => typeof v === 'number' && isFinite(v);
/* cluster-render refuses a hosted layer smaller than this. */
const MIN_W = 64, MIN_H = 32;

function place(host, rect, vw, vh) {
    if (!host || !host.into) return null;
    if (host.shown === 0 || host.shown === false) return { hidden: true };
    if (!(host.w > 0 && host.h > 0 && num(host.x) && num(host.y))) return null;
    /* no part named: all of the map target (1088x480) */
    const src = host.src_w > 0 && host.src_h > 0 ? { x: host.src_x || 0, y: host.src_y || 0, w: host.src_w, h: host.src_h } : { x: 0, y: 0, w: 1088, h: 480 };
    const kx = vw / rect.w, ky = vh / rect.h;
    const x0 = Math.max(src.x, rect.x), y0 = Math.max(src.y, rect.y);
    const x1 = Math.min(src.x + src.w, rect.x + rect.w), y1 = Math.min(src.y + src.h, rect.y + rect.h);
    if (x1 <= x0 || y1 <= y0) return null;
    /* whole chroma samples, and a width and height the renderer takes */
    const cx = Math.ceil((x0 - rect.x) * kx / 2) * 2, cy = Math.ceil((y0 - rect.y) * ky / 2) * 2;
    const cw = Math.floor((Math.min(vw, Math.round((x1 - rect.x) * kx)) - cx) / 4) * 4;
    const ch = Math.floor((Math.min(vh, Math.round((y1 - rect.y) * ky)) - cy) / 4) * 4;
    if (cw < MIN_W || ch < MIN_H) return null;
    const sx = host.w / src.w, sy = host.h / src.h;
    const x = Math.round(host.x + (rect.x + cx / kx - src.x) * sx), y = Math.round(host.y + (rect.y + cy / ky - src.y) * sy);
    const w = Math.min(host.x + host.w - x, Math.round(cw / kx * sx)), h = Math.min(host.y + host.h - y, Math.round(ch / ky * sy));
    if (w < MIN_W || h < MIN_H) return null;
    return { crop: { x: cx, y: cy, w: cw, h: ch }, x: x, y: y, w: w, h: h, vw: cw, vh: ch };
}

function cut(atlas, vw, vh, c, out) {
    for (let r = 0; r < c.h; r++) {
        const from = (c.y + r) * vw + c.x;
        atlas.copy(out, r * c.w, from, from + c.w);
    }
    const base = vw * vh, to = c.w * c.h, half = c.w / 2, cx = c.x / 2;
    for (let r = 0; r < c.h / 2; r++) {
        const from = base + (c.y / 2 + r) * vw, at = to + r * c.w;
        atlas.copy(out, at, from + cx, from + cx + half);
        atlas.copy(out, at + half, from + vw / 2 + cx, from + vw / 2 + cx + half);
    }
    return out;
}

/* The place's layout (cluster-render 0.10, PROTOCOL.md "The host's layout": carried
 * to every app, read by none but us): a theme whose rev pointer races says so. */
function racing(host) { return !!host && !!host.into && /\/race$/.test(String(host.layout || '')); }

/* The map and the theme's own pointers go to the display over one connection,
 * one behind the other. A map that scrolls was written at up to 5.5 MB a second,
 * which is more than that connection was measured to carry (4.2 MB a second on a
 * G22): the pointers then waited behind a queue of pictures, half a second and
 * more. So a hosted map goes in cluster-render's packed form alone (half a byte a
 * pixel, a third of the exact one), at no more than RATE; a still or slow map
 * costs little and has all its pictures. While the theme says its revs race: a
 * picture every RACE_MS.
 *   wait(now)          0: a picture may go; else ms until one may
 *   sent(bytes, now)   one went
 *   cost(a, b, w, h, packed)   about what the renderer writes to turn atlas a into
 *       b (a null: all of it): the luma's 4 rows x 64 pixels that differ */
const RATE = 3000, BURST = 150 * RATE, RACE_MS = 400;      /* bytes a ms */
class Flow {
    constructor() { this.room = BURST; this.at = null; this.last = null; this.race = false; }
    wait(now) {
        if (this.at === null || now < this.at) this.at = now;
        this.room = Math.min(BURST, this.room + (now - this.at) * RATE);
        this.at = now;
        const gap = this.race && this.last !== null && now >= this.last ? Math.max(0, this.last + RACE_MS - now) : 0;
        return Math.max(gap, this.room > 0 ? 0 : Math.ceil((1 - this.room) / RATE));
    }
    sent(bytes, now) { this.room -= bytes; this.last = now; }
}
const SPAN = 64;
function cost(a, b, w, h, packed) {
    const each = packed ? 0.5 : 1.5;
    if (!a || a.length !== b.length) return w * h * each;
    let n = 0;
    for (let y = 0; y < h; y += 4) {
        const r0 = y * w, r1 = (y + 2) * w;
        for (let x = 0; x < w; x += SPAN) {
            const e = Math.min(x + SPAN, w);
            if (b.compare(a, r0 + x, r0 + e, r0 + x, r0 + e) !== 0 || b.compare(a, r1 + x, r1 + e, r1 + x, r1 + e) !== 0) n += e - x;
        }
    }
    return n * 4 * each;
}

module.exports = { place, cut, racing, cost, Flow, RATE, RACE_MS };
