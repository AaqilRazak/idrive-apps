// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/**
 * The drawn page on the screen: mgu-render (the Store's renderer) draws it,
 * inside this app's own HMI page ('embed') or, while the HMI has not loaded
 * the renderer's page template, on a layer over it ('layer'). Without the
 * renderer there is no mode, and the app shows its plain list.
 *
 * Touch in the box comes straight here. The controller comes one of three
 * ways, as the head unit allows:
 *   - the renderer holds it for us (the HMI's controller gate): X_CCU;
 *   - the HMI moves its focus over invisible buttons, one per item: proxies;
 *   - in 'embed' where it does not do that, from FrontCCU over SOME/IP,
 *     until a proxy is pressed.
 * Turning moves the focus, a push presses, a tilt goes across the columns.
 *
 * How the Store does all this on iDrive 7 (Robert Nisipeanu's mgu-store,
 * apps/robertn_store/src/store_drawn.js, GPL-3.0) is what this follows.
 * Emits 'mode' (null, 'layer', 'embed').
 */
'use strict';

const EventEmitter = require('events');
const { RenderClient } = require('./mgu_render_client.js');
const { page, kit, W, H, SECTIONS } = require('./ui.js');

const KEEPALIVE_MS = 1000;                  // the renderer hides an app silent for 3 s
const CLOSED_RESHOW_MS = 700;               // a touch beside a layer hid it, and the page stayed
const DIAL_MAX = 24;                        // more detents at once: a stale sample
const PUSHED = ['DREHGEBER_KURZ_GEDRUECKT', 'DREHGEBER_LANG_GEDRUECKT', 1, 2], RELEASED = ['KEINE_BETAETIGUNG', 0];
const TILT = { NORD_KURZ_GEDRUECKT: 'N', NORD_LANG_GEDRUECKT: 'N', OST_KURZ_GEDRUECKT: 'E', OST_LANG_GEDRUECKT: 'E',
    SUED_KURZ_GEDRUECKT: 'S', SUED_LANG_GEDRUECKT: 'S', WEST_KURZ_GEDRUECKT: 'W', WEST_LANG_GEDRUECKT: 'W',
    1: 'N', 2: 'N', 4: 'E', 5: 'E', 7: 'S', 8: 'S', 10: 'W', 11: 'W' };
const CENTRED = ['MITTELSTELLUNG', 0];
const tiltOf = (v, last) => TILT[v] || (CENTRED.indexOf(v) >= 0 ? null : last);
/* FrontCCU's tilts the HMI does not act on itself (north: its menu, west: BACK) */
const FRONT_TILTS = ['E', 'S'];

class Screen extends EventEmitter {
    /* host: { log, model() (ui.js's, without section, focus, pressed), act(act), proxies (count),
     * proxy(mode, i, label | null) } */
    constructor(host, client) {
        super();
        this.host = host;
        this.log = host.log;
        this.gpu = client || new RenderClient('mhd_control', this.log, { kit: kit, mode: null });
        this.mode = null;
        this.section = SECTIONS[0];
        this.focus = -1;                    // the controller's item; none until it is used
        this.items = [];
        this.hostShown = false;             // our HMI page shows
        this.focusLost = false;             // an HMI pop-up has its focus
        this.suspended = false;             // the HMI's keyboard is up
        this.closedHide = false;
        this.drawing = false;
        this.dirty = false;
        this.sentAt = 0;
        this.touch = null;
        this.ccu = null;
        this.front = null;
        this.proxiesWork = false;
        this.controller = false;
        this.gpu.fps(30);
        this.gpu.on('ready', (screen, info) => this._ready(info));
        this.gpu.on('close', () => this._setMode(null));
        this.gpu.on('tick', () => { if (this.dirty) this.render(); });
        this.gpu.on('touch', (phase, x, y) => this._touch(phase, x, y));
        this.gpu.on('ccu', (e) => this._ccu(e));
        this.gpu.on('closed', () => {
            this.closedHide = true;
            this._update();
            this.reshow = setTimeout(() => { this.closedHide = false; this._update(); }, CLOSED_RESHOW_MS);
        });
    }

    connect() { this.gpu.connect(); }

    close() {
        clearInterval(this.keepalive);
        clearTimeout(this.reshow);
        this.gpu.removeAllListeners('close');
        this.gpu.close();
    }

    _ready(info) {
        const mode = !info ? null : info.modes.indexOf('embed') >= 0 ? 'embed' : info.modes.indexOf('layer') >= 0 ? 'layer' : null;
        if (mode) {
            const b = mode === 'embed' ? info.embedBox : info.appArea, s = Math.min(b.w / W, b.h / H);
            this.gpu.mode(mode);
            this.gpu.place({ x: b.x, y: b.y, w: b.w, h: b.h, scale: s, ox: (b.w - W * s) / 2, oy: (b.h - H * s) / 2 });
            this.controller = !!info.controller;
            this.log.info('renderer: ' + mode + ' ' + b.w + 'x' + b.h + ' at ' + b.x + ',' + b.y + (this.controller ? ', with the controller' : ''));
        } else {
            this.log.info('renderer: ' + (info ? 'offers no mode now' : 'not one this app knows'));
        }
        this._setMode(mode);
        this._update();
    }

    _setMode(mode) {
        if (mode === this.mode) return;
        this.mode = mode;
        this.touch = null;
        this.ccu = null;
        this.hostShown = false;
        this.focusLost = false;
        this._update();
        this.emit('mode', mode);
    }

    /* The HMI showed or hid our page, or gave it or took its focus. */
    setShown(shown) { this.hostShown = shown; if (shown) this.focusLost = false; this._update(); }
    setFocused(focused) { this.focusLost = !focused; this._update(); }
    suspend(on) { this.suspended = on; this._update(); }
    /* the page opened anew */
    reset() { this.section = SECTIONS[0]; this.focus = -1; }

    _update() {
        const on = !!this.mode && this.hostShown && !this.suspended && !this.closedHide && !(this.mode === 'layer' && this.focusLost);
        if (on === this.drawing && on === this.gpu.visible) return;
        this.drawing = on;
        this.touch = null;
        this.gpu.claim(on ? [{ x: 0, y: 0, w: W, h: H }] : []);
        this.gpu.grab(on && this.controller);
        clearInterval(this.keepalive);
        if (on) {
            this.sentAt = 0;
            this.render();
            this.keepalive = setInterval(() => {
                if (Date.now() - this.sentAt < KEEPALIVE_MS) return;
                if (this.dirty) { this.sentAt = 0; this.render(); } else this.gpu.alive();
            }, KEEPALIVE_MS / 2);
        }
        this.gpu.show(on);
    }

    _build() {
        const p = page(Object.assign(this.host.model(), { section: this.section, focus: this.focus, pressed: this.touch ? this.touch.item : -1 }));
        this.items = p.items;
        if (this.focus >= p.items.length) this.focus = p.items.length - 1;
        return p;
    }

    /* Draws the page as it is now: at once, or when the renderer has shown the frame before. */
    render() {
        if (!this.mode) return;
        const p = this._build();
        for (let i = 0; i < this.host.proxies; i++) this.host.proxy(this.mode, i, p.items[i] ? p.items[i].label : null);
        if (!this.drawing) return;
        if (this.gpu.waiting && Date.now() - this.sentAt < KEEPALIVE_MS) { this.dirty = true; return; }
        this.dirty = false;
        this.sentAt = Date.now();
        this.gpu.frame(p.frame);
    }

    /* from: 'dial' (the focus is ours to move), 'touch', 'proxy' (the HMI's) */
    _press(i, from) {
        const it = this.items[i];
        if (!it) return;
        if (it.act.do === 'section') {
            this.section = it.act.section;
            if (from === 'dial') this.focus = this._firstChoice();
            this.render();
        } else {
            this.host.act(it.act);
            this.render();
        }
    }

    /* the choice in use, else the first */
    _firstChoice() {
        const kind = this.section, m = this.host.model();
        return SECTIONS.length + (kind !== 'configure' && m[kind].value !== null ? m[kind].value : 0);
    }

    /* ---- touch ---- */
    _hit(x, y) { return this.items.findIndex((i) => x >= i.x && x < i.x + i.w && y >= i.y - 7 && y < i.y + i.h + 7); }

    _touch(phase, x, y) {
        if (!this.drawing) return;
        if (phase === 'down') {
            this.touch = { item: this._hit(x, y) };
            this.focus = -1;
        } else if (!this.touch) {
            return;
        } else if (phase === 'move') {
            if (this.touch.item < 0 || this._hit(x, y) === this.touch.item) return;
            this.touch.item = -1;               // slid off: no press
        } else {
            const i = this.touch.item;
            this.touch = null;
            if (i >= 0 && phase === 'up' && this._hit(x, y) === i) { this._press(i, 'touch'); return; }
        }
        this.render();
    }

    /* ---- the controller ---- */
    _dial(from, to, pushed) {
        if (!this.drawing || !this.items.length) return;
        const steps = ((to - from + 0x18000) % 0x10000) - 0x8000;
        if (to !== 0xffff && from !== 0xffff && steps && Math.abs(steps) <= DIAL_MAX) {
            this.focus = this.focus < 0 ? SECTIONS.indexOf(this.section) : Math.max(0, Math.min(this.items.length - 1, this.focus + steps));
            this.render();
        }
        /* a push with nothing focused only shows where it is */
        if (pushed && this.focus < 0) { this.focus = SECTIONS.indexOf(this.section); this.render(); } else if (pushed) this._press(this.focus, 'dial');
    }

    _tilt(dir) {
        if (!this.drawing || !this.items.length) return;
        const at = this.items[this.focus];
        let to = this.focus;
        if (!at) to = SECTIONS.indexOf(this.section);
        else if (dir === 'E' && at.column === 0) to = this._firstChoice();
        else if (dir === 'W' && at.column === 1) to = SECTIONS.indexOf(this.section);
        else if (dir === 'N' || dir === 'S') {
            const next = this.items[this.focus + (dir === 'S' ? 1 : -1)];
            if (next && next.column === at.column) to = this.focus + (dir === 'S' ? 1 : -1);
        }
        if (to !== this.focus) { this.focus = to; this.render(); }
    }

    _ccu(e) {
        const last = this.ccu, tilt = tiltOf(e.tilt, last ? last.dir : null);
        this.ccu = { knob: e.knob, press: e.press, seq: e.seq, dir: tilt };
        if (!last) return;                      // where it stood before
        this._dial(last.knob, e.knob, !!e.press && e.press !== last.press && e.seq !== last.seq);
        if (tilt && tilt !== last.dir) this._tilt(tilt);
    }

    /* FrontCCU.statusRotaryEncoderState */
    frontCcu(s) {
        const last = this.front;
        const op = s && s.frontRotaryEncoderOperation, push = s && s.frontRotaryEncoderPushButton, seq = s && s.frontSequenceNumberOperatingElement;
        const pushed = PUSHED.indexOf(push) >= 0, tilt = tiltOf(s && s.frontRotaryEncoderDeflection, last ? last.tilt : null);
        this.front = { knob: typeof op === 'number' && op !== 0xffff ? op : last ? last.knob : 0xffff,
            press: pushed || (RELEASED.indexOf(push) < 0 && !!last && last.press), seq: pushed ? seq : last && last.seq, tilt: tilt };
        if (!last || this.mode !== 'embed' || this.controller || this.proxiesWork || this.focusLost) return;
        this._dial(last.knob, this.front.knob, pushed && (!last.press || (seq !== undefined && seq !== last.seq)));
        if (FRONT_TILTS.indexOf(tilt) >= 0 && tilt !== last.tilt) this._tilt(tilt);
    }

    proxyFocus(i, focused) {
        if (!focused || !this.drawing || !this.items[i]) return;
        this.focus = i;
        this.render();
    }

    proxyPress(i) {
        if (!this.drawing || !this.items[i]) return;
        this.proxiesWork = true;                // the HMI drives them: FrontCCU stands down
        this.focus = i;
        this._press(i, 'proxy');
    }
}

module.exports = { Screen };
