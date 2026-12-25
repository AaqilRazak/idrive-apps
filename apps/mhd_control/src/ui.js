// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/**
 * The drawn page: what to draw for a model, and what on it can be pressed.
 * Sections on the left, the chosen one's picture and state in the middle,
 * its choices on the right. Laid out for W x H, the renderer scales it.
 *
 *   page(model) -> { frame (for RenderClient.frame), items }
 *   items: { x, y, w, h, act, label, column }, the sections first, then the
 *   choices, in the controller's order.
 *
 * The draw ops are mgu-render's (its PROTOCOL.md, "Draw ops").
 */
'use strict';

const zlib = require('zlib');
const art = require('./art.js');
const { decode } = require('./png.js');

const W = 1796, H = 632;
const OP = { CLEAR: 1, RECT: 2, RRECT: 4, RSTROKE: 5, TRIS: 10, GLYPHS: 11, IMAGE: 18 };
const C = { bg: 0x060607ff, white: 0xffffffff, text: 0xe9ebeeff, dim: 0x9a9fa6ff, faint: 0x5d6268ff, line: 0x2c2f33ff,
    red: 0xe3121fff, redDark: 0x7a0a11ff, redNone: 0xe3121f00, bad: 0xff6b5eff };
const LEFT = { x: 36, w: 384 }, MID = { x: 450, w: 810 }, RIGHT = { x: 1290, w: 474 };
const SECTIONS = ['map', 'flap', 'cooling', 'configure'];
const SECTION_NAMES = { map: 'MAP', flap: 'EXHAUST FLAP', cooling: 'MAX COOLING', configure: 'CONFIGURE' };
const TITLES = { map: 'MAP SELECTION', flap: 'EXHAUST FLAP', cooling: 'MAX COOLING', configure: 'MAP NAMES' };
const VALUES = { flap: ['STOCK', 'ALWAYS OPEN', 'ALWAYS CLOSED'], cooling: ['OFF', 'ON'] };

/* What RenderClient uploads once per connection: the atlases and pictures a frame names. */
const FONT_IDS = {}, atlases = {};
Object.keys(art.FONTS).forEach((name, i) => {
    const f = art.FONTS[name], packed = Buffer.from(f.z, 'base64');
    FONT_IDS[name] = i + 1;
    atlases[i + 1] = { atlasW: f.atlasW, atlasH: f.atlasH, packed: () => packed, get alpha() { return zlib.inflateSync(packed); } };
});
const PICTURE_IDS = {}, images = {};
Object.keys(art.PICTURES).forEach((name, i) => { PICTURE_IDS[name] = i + 1; images[i + 1] = name; });
const kit = {
    atlasById: (id) => atlases[id],
    rampList: [],
    layerById: new Map(),
    /* unpacked when it is sent, not kept */
    imageById: { get: (id) => (images[id] ? decode(Buffer.from(art.PICTURES[images[id]], 'base64')) : undefined) },
};

class Frame {
    constructor() {
        this.buf = new ArrayBuffer(4 * 16384);
        this.u = new Uint32Array(this.buf);
        this.f = new Float32Array(this.buf);
        this.n = 0;
        this.atlases = new Set();
        this.images = new Set();
    }
    words() { return this.u.slice(0, this.n); }
    _op(op) { this.u[this.n++] = op; }
    _f() { for (let i = 0; i < arguments.length; i++) this.f[this.n++] = arguments[i]; }
    clear(c) { this._op(OP.CLEAR); this.u[this.n++] = c; }
    rect(x, y, w, h, c) { this._op(OP.RECT); this._f(x, y, w, h); this.u[this.n++] = c; }
    rrect(x, y, w, h, r, c) { this._op(OP.RRECT); this._f(x, y, w, h, r); this.u[this.n++] = c; }
    stroke(x, y, w, h, r, lw, c) { this._op(OP.RSTROKE); this._f(x, y, w, h, r, lw); this.u[this.n++] = c; }
    /* a quadrilateral, each corner its colour: [x, y, colour] x 4, around */
    shade(p) {
        this._op(OP.TRIS);
        this.u[this.n++] = 2;
        [0, 1, 2, 0, 2, 3].forEach((i) => { this._f(p[i][0], p[i][1]); this.u[this.n++] = p[i][2]; });
    }
    fade(x, y, w, h, from, to) { this.shade([[x, y, from], [x + w, y, to], [x + w, y + h, to], [x, y + h, from]]); }
    image(name, x, y, w, h) {
        const id = PICTURE_IDS[name];
        this.images.add(id);
        this._op(OP.IMAGE); this._f(x, y, w, h, 0); this.u[this.n++] = id;
    }
    /* y: the letters' foot. opts: align 'left' | 'center' | 'right', track px, max px (drawn smaller to fit). Returns the width. */
    text(font, str, x, y, c, opts) {
        const o = opts || {}, f = art.FONTS[font], id = FONT_IDS[font], track = o.track || 0;
        const glyphs = String(str).split('').map((ch) => f.glyphs[ch.charCodeAt(0) - 32] || f.glyphs[31]);
        let w = glyphs.reduce((sum, g) => sum + g[4] + track, 0) - track;
        const s = o.max && w > o.max ? o.max / w : 1;
        w *= s;
        let at = o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x;
        if (s === 1) { at = Math.round(at); y = Math.round(y); }
        this.atlases.add(id);
        this._op(OP.GLYPHS);
        this.u[this.n++] = id; this.u[this.n++] = c; this.u[this.n++] = glyphs.length;
        glyphs.forEach((g) => {
            this._f((s === 1 ? Math.round(at) : at) - g[3] * s, y - f.asc * s, g[2] * s, f.h * s, g[0], g[1], g[0] + g[2], g[1] + f.h);
            at += (g[4] + track) * s;
        });
        return w;
    }
}

/* The name a map goes by: its own, or "MAP n". */
const mapName = (m, i) => (m.names[i] || 'Map ' + (i + 1)).toUpperCase();

/* Where a value comes from, in a line. */
function source(kind, v) {
    if (v.value === null) {
        return kind === 'cooling' ? 'It cannot be read back: this shows what you set here'
            : kind === 'map' ? 'Active map unknown until you switch' : 'Setting unknown until you choose';
    }
    const slot = kind === 'map' ? 'Slot ' + (v.value + 1) + ' - ' : '';
    const text = { dme: 'read from the engine computer', old: 'as last read, no answer now', set: 'taken by the engine computer', last: 'as last set here' }[v.from] || '';
    return slot + (slot ? text : text.charAt(0).toUpperCase() + text.slice(1));
}

/* The chosen section: { picture, big, line, active, options: [{ text, slot, act }] } */
function content(m) {
    if (m.section === 'configure') {
        return { picture: 'ecu', big: 'NAME YOUR MAPS', line: 'Pick a map, then type its name', active: null,
            options: m.names.map((n, i) => ({ text: mapName(m, i), slot: i + 1, act: { do: 'rename', map: i } }))
                .concat([{ text: 'CLEAR ALL NAMES', act: { do: 'clear' } }]) };
    }
    const kind = m.section, v = m[kind], busy = m.busy && m.busy.kind === kind ? m.busy.value : null;
    const names = kind === 'map' ? m.names.map((n, i) => mapName(m, i)) : VALUES[kind];
    const picture = kind === 'map' ? 'ecu' : kind === 'cooling' ? (v.value === 1 ? 'fan_on' : 'fan_off')
        : 'flap_' + (v.value === null ? 'stock' : ['stock', 'open', 'closed'][v.value]);
    return { picture: picture, big: v.value === null ? (kind === 'cooling' ? 'NOT SET' : 'UNKNOWN') : names[v.value], line: source(kind, v),
        unknown: v.value === null, active: v.value, busy: busy,
        options: names.map((text, i) => ({ text: text, slot: kind === 'map' ? i + 1 : null, act: { do: 'set', kind: kind, value: i } })) };
}

/* model: { section, focus, pressed (indexes into items, or -1), names [4], map, flap, cooling ({ value, from }), busy,
 * status: { text, bad } } */
function page(m) {
    const r = new Frame(), items = [], c = content(m);
    r.clear(C.bg);
    [MID.x - 14, RIGHT.x - 14].forEach((x) => r.rect(x, 30, 2, H - 60, C.line));

    SECTIONS.forEach((s, i) => {
        const y = 34 + i * 88, it = { x: LEFT.x, y: y, w: LEFT.w, h: 74, act: { do: 'section', section: s }, label: SECTION_NAMES[s], column: 0 };
        items.push(it);
        if (s === m.section) {
            r.fade(it.x, y, it.w, it.h, C.red, C.redDark);
            r.rect(it.x, y, 6, it.h, C.white);
        } else {
            r.rect(it.x, y + it.h + 6, it.w, 2, C.line);
        }
        r.text('item', SECTION_NAMES[s], it.x + 30, y + 48, s === m.section ? C.white : C.dim, { track: 1.5 });
    });

    /* the name */
    const nx = LEFT.x + 26, ny = 500;
    const nw = r.text('logo', 'AAQIL', nx + 6, ny, C.white, { track: 3 });
    r.shade([[nx, ny + 14, C.red], [nx + nw + 74, ny + 14, C.redNone], [nx + nw + 70, ny + 21, C.redNone], [nx - 4, ny + 21, C.red]]);
    r.text('small', 'RAZAK', nx + 6, ny + 54, C.dim, { track: 13 });

    /* the middle */
    const cx = MID.x + MID.w / 2 - 7;
    r.text('title', TITLES[m.section], cx, 60, C.dim, { align: 'center', track: 4 });
    r.image(c.picture, cx - art.W / 2, 80, art.W, art.H);
    const bw = r.text('big', c.big, cx, 468, c.unknown ? C.faint : C.white, { align: 'center', track: 1, max: MID.w - 70 });
    r.rect(cx - bw / 2 - 12, 484, bw + 24, 4, c.unknown ? C.line : C.red);
    r.text('small', c.line, cx, 530, C.dim, { align: 'center', max: MID.w - 40 });
    r.text('small', m.status.text, cx, 578, m.status.bad ? C.bad : C.text, { align: 'center', max: MID.w - 40 });

    /* the choices */
    c.options.forEach((o, i) => {
        const y = 34 + i * 88, on = c.active === i, busy = c.busy === i;
        items.push({ x: RIGHT.x, y: y, w: RIGHT.w, h: 74, act: o.act, label: o.text, column: 1 });
        if (on) r.fade(RIGHT.x, y, RIGHT.w, 74, C.red, C.redDark); else r.rect(RIGHT.x, y + 80, RIGHT.w, 2, C.line);
        let x = RIGHT.x + 26;
        if (o.slot) { r.text('small', String(o.slot), x, y + 47, on ? C.white : C.faint); x += 34; }
        const tag = busy ? 'SETTING' : on ? 'ACTIVE' : '';
        const tw = tag ? r.text('small', tag, RIGHT.x + RIGHT.w - 22, y + 46, busy ? C.text : C.white, { align: 'right', track: 1 }) + 16 : 0;
        r.text('item', o.text, x, y + 48, on ? C.white : C.text, { track: 1, max: RIGHT.x + RIGHT.w - 22 - tw - x });
    });

    const f = items[m.focus], p = items[m.pressed];
    if (p) r.rrect(p.x, p.y, p.w, p.h, 2, 0xffffff2e);
    if (f) r.stroke(f.x - 3, f.y - 3, f.w + 6, f.h + 6, 4, 3, C.white);
    return { frame: r, items: items };
}

module.exports = { page, kit, W, H, SECTIONS };
