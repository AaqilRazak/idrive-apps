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
 *   grown(host)         the rows a theme wants above and below the picture (0.5.2)
 *   racing(host)        the theme says its rev pointer races: it needs the way to
 *       the display more than the map does
 *   new Flow()          when a picture may go (0.5.1), below */
'use strict';

const num = (v) => typeof v === 'number' && isFinite(v);
/* cluster-render refuses a hosted layer smaller than this. */
const MIN_W = 64, MIN_H = 32;

/* A theme's place can be higher than the part of the map that goes there: the
 * layout's owner says so, '<any name>-grow<N>/...' (N px of the panel above the
 * picture, the rest below). cluster-render can draw such edges itself, but since
 * its 0.11.12 with a program so large that it reset a G20's cluster; here they are
 * part of the picture, and the display draws no more than that.
 * -> { top, bottom } in the part's own pixels (even, the whole a multiple of 4),
 * or null: a place in the picture's own shape. */
function grown(host) {
    const m = /-grow(\d{1,3})\/[a-z0-9_-]+$/.exec(String((host && host.layout) || ''));
    if (!m || !(host.w > 0 && host.h > 0 && host.src_w > 0 && host.src_h > 0)) return null;
    const k = host.src_w / host.w, more = Math.floor((host.h * k - host.src_h) / 4) * 4;
    if (more < 4 || more > host.src_h / 2) return null;
    const top = Math.min(more, Math.round(Number(m[1]) * k / 2) * 2);
    return { top: top, bottom: more - top };
}

function place(host, rect, vw, vh) {
    if (!host || !host.into) return null;
    if (host.shown === 0 || host.shown === false) return { hidden: true };
    const g = grown(host);
    if (g) {
        /* the part itself, in the shape it has; then the rows round it */
        const k = host.h / (host.src_h + g.top + g.bottom), in_ = place(Object.assign({}, host, { layout: '', y: 0, h: host.src_h }), rect, vw, vh);
        const whole = in_ && !in_.hidden && in_.crop.h === host.src_h && in_.h === host.src_h && vh === rect.h && vw === rect.w;
        if (whole && in_.vh + g.top + g.bottom <= 720) return { crop: in_.crop, x: in_.x, y: host.y, w: in_.w, h: Math.round(host.src_h * k + (g.top + g.bottom) * k), vw: in_.vw, vh: in_.vh + g.top + g.bottom, grow: g };
    }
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

function cut(atlas, vw, vh, c, out, grow) {
    const g = grow || { top: 0, bottom: 0 }, high = c.h + g.top + g.bottom;
    for (let r = 0; r < c.h; r++) {
        const from = (c.y + r) * vw + c.x;
        atlas.copy(out, (g.top + r) * c.w, from, from + c.w);
    }
    const base = vw * vh, to = c.w * high, half = c.w / 2, cx = c.x / 2;
    for (let r = 0; r < c.h / 2; r++) {
        const from = base + (c.y / 2 + r) * vw, at = to + (g.top / 2 + r) * c.w;
        atlas.copy(out, at, from + cx, from + cx + half);
        atlas.copy(out, at + half, from + vw / 2 + cx, from + vw / 2 + cx + half);
    }
    return grow ? edges(out, c.w, high, g) : out;
}

/* The rows above and below (grown): the picture's own row INSET in from its edge
 * drawn on, softer along the row (BLUR px either way) and darker with the distance;
 * the picture's first FADE rows come out of it. out: the atlas with room for them,
 * the picture already in its middle (cut's `grow`). */
const INSET = 2, FADE = 8, BLUR = 18, DIM = 216, LEAST = 0.25;
function soft(row, from, n, out) {
    /* a running mean, twice: near enough to a bell */
    let a = row, at = from;
    for (let pass = 0; pass < 2; pass++) {
        const r = Math.min(BLUR >> 1, n - 1); let sum = 0;
        for (let i = -r; i <= r; i++) sum += a[at + Math.max(0, i)];
        const b = pass ? out : new Uint8Array(n), w = 2 * r + 1;
        for (let x = 0; x < n; x++) { b[x] = (sum + r) / w; sum += a[at + Math.min(n - 1, x + r + 1)] - a[at + Math.max(0, x - r)]; }
        a = b; at = 0;
    }
    return out;
}
function edges(out, w, h, g) {
    const line = new Uint8Array(w);
    /* one plane's rows: from `base`, `wide` bytes a row of n samples at x, `rows` of them; mid: what no colour is */
    const plane = (base, x, n, rows, t, b, mid, half) => [[t, 1], [b, -1]].forEach((s) => {
        const many = s[0]; if (!many) return;
        const first = s[1] > 0 ? t : rows - b - 1, src = first + s[1] * (INSET / half);
        soft(out, base + src * w + x, n, line);
        for (let d = 1; d <= many; d++) {
            const k = Math.max(LEAST, 1 - d * half / DIM), to = base + (first - s[1] * d) * w + x;
            for (let i = 0; i < n; i++) out[to + i] = mid + (line[i] - mid) * k + 0.5;
        }
        for (let d = 0; d < FADE / half; d++) {
            const k = (d + 0.5) / (FADE / half), to = base + (first + s[1] * d) * w + x;
            for (let i = 0; i < n; i++) out[to + i] = line[i] + (out[to + i] - line[i]) * k + 0.5;
        }
    });
    plane(0, 0, w, h, g.top, g.bottom, 0, 1);
    plane(w * h, 0, w / 2, h / 2, g.top / 2, g.bottom / 2, 128, 2);
    plane(w * h, w / 2, w / 2, h / 2, g.top / 2, g.bottom / 2, 128, 2);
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
 *   cost(a, b, w, h, packed, grow)   about what the renderer writes to turn atlas a
 *       into b (a null: all of it): the luma's 4 rows x 64 pixels that differ. The
 *       rows round a grown picture change with its own first and last, and are one
 *       soft shade: they are left out */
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
function cost(a, b, w, h, packed, grow) {
    const each = packed ? 0.5 : 1.5;
    if (!a || a.length !== b.length) return w * (h - (grow ? grow.top + grow.bottom : 0)) * each;
    let n = 0;
    for (let y = grow ? grow.top : 0; y < h - (grow ? grow.bottom : 0); y += 4) {
        const r0 = y * w, r1 = (y + 2) * w;
        for (let x = 0; x < w; x += SPAN) {
            const e = Math.min(x + SPAN, w);
            if (b.compare(a, r0 + x, r0 + e, r0 + x, r0 + e) !== 0 || b.compare(a, r1 + x, r1 + e, r1 + x, r1 + e) !== 0) n += e - x;
        }
    }
    return n * 4 * each;
}

module.exports = { place, grown, cut, racing, cost, Flow, RATE, RACE_MS };
