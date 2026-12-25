// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* The drawn page: the app against a fake renderer on a real socket
 * (fake_renderer.js), head unit (fake_hmi.js) and car (fake_car.js).
 *   node tools/test_screen.js                                   (Node 8 on) */
'use strict';
const assert = require('assert');
const os = require('os');
const path = require('path');
const SOCK = path.join(os.tmpdir(), 'mhd-render-' + process.pid + '.sock');
process.env.MGU_RENDERD_SOCKET = SOCK;
const { STATE, EMBED, LAYER, byName, hmi, car, logs, status, start, dial, text, saved, end, clean } = require('./fake_hmi.js');
const { sleep, until } = require('./fake_car.js');
const { FakeRenderer } = require('./fake_renderer.js');
const { page, W, H } = require('../src/ui.js');

/* every page there is stays inside its box and names only what exists */
function checkPages() {
    const long = 'WWWWWWWWWWWWWWWWWWWWWWWW', v = (value) => ({ value: value, from: value === null ? null : 'dme' });
    let n = 0;
    ['map', 'flap', 'cooling', 'configure'].forEach((section) => [null, 0, 1, 2, 3].forEach((value) => [['', '', '', ''], [long, 'Stock', '~!@#$%^', '']].forEach((names) => {
        const at = (kind, count) => v(value !== null && value < count ? value : null);
        const p = page({ section, focus: 5, pressed: 1, names, map: at('map', 4), flap: at('flap', 3), cooling: at('cooling', 2),
            busy: { kind: section, value: 0 }, status: { text: long + long + long, bad: true } });
        assert(p.items.length <= 9, 'as many buttons as items');
        const w = p.frame.words(), f = new Float32Array(w.buffer), sizes = { 1: 1, 2: 5, 4: 6, 5: 7, 18: 6 };
        let i = 0;
        while (i < w.length) {
            const op = w[i++];
            if (op === 10) { i += 1 + w[i] * 9; continue; }
            if (op === 11) {
                const count = w[i + 2]; i += 3;
                for (let g = 0; g < count; g++, i += 8) assert(f[i] >= 0 && f[i] + f[i + 2] <= W && f[i + 1] >= 0 && f[i + 1] + f[i + 3] <= H, section + ': a letter outside');
                continue;
            }
            assert(sizes[op], 'op ' + op);
            if (op !== 1) assert(f[i] >= 0 && f[i + 1] >= 0 && f[i] + f[i + 2] <= W && f[i + 1] + f[i + 3] <= H, section + ': op ' + op + ' outside');
            i += sizes[op];
        }
        assert.strictEqual(i, w.length);
        n++;
    })));
    return n;
}

const LEFT = 200, RIGHT = 1500, row = (i) => 34 + i * 88 + 37;
const NAMES = ['map', 'flap', 'cooling', 'configure'];

(async () => {
    const pages = checkPages();
    const r = new FakeRenderer(SOCK);
    await r.listen();
    const app = start(), screen = () => app._screen;
    await until('the drawn page', () => r.shown && r.frames > 0 && hmi.at === EMBED);
    assert.strictEqual(hmi.entry, EMBED);
    assert.deepStrictEqual([r.mode, r.place.x, r.place.y, r.place.w, r.place.h, r.place.scale], [2, 104, 88, 1796, 632, 1]);
    assert.strictEqual(r.claims, 1);
    await until('the car read', () => app._dme.flap.from === 'dme');
    assert.deepStrictEqual(car.commands(), [], 'opening sets nothing');
    assert(r.atlases.size === 5 && r.pictures.size >= 1);
    assert(status.indexOf('active') >= 0);
    /* a still page: hardly drawn again, but heard from (the renderer hides an app silent for 3 s) */
    await sleep(200);
    const quiet = r.frames;
    let gap = 0;
    for (let i = 0; i < 26; i++) { await sleep(100); gap = Math.max(gap, Date.now() - r.heard); }
    assert(r.frames - quiet <= 4, (r.frames - quiet) + ' frames of a still page');
    assert(gap < 1800, 'silent for ' + gap + ' ms');

    /* touch */
    r.tap(LEFT, row(1));
    await until('the flap page', () => screen().section === 'flap');
    assert.deepStrictEqual(car.commands(), [], 'a section sends nothing');
    r.tap(RIGHT, row(1));
    await until('open', () => app._dme.flap.value === 1 && app._dme.flap.from === 'dme' && !app._dme.busy);
    assert.deepStrictEqual(car.commands(), ['2F0201']);
    r.touch(1, RIGHT, row(2)); r.touch(2, RIGHT, row(0)); r.touch(3, RIGHT, row(0));    // slid off
    r.touch(1, RIGHT, row(2)); r.touch(2, 700, 300); r.touch(3, RIGHT, row(2));         // away and back
    r.tap(800, 300); r.tap(RIGHT, row(5));                                              // nothing there
    await sleep(80);
    assert.deepStrictEqual(car.commands(), ['2F0201']);
    r.tap(RIGHT, row(2)); r.tap(RIGHT, row(0));                                         // two at once: the first
    await until('closed', () => car.flap === 2 && !app._dme.busy);
    assert.deepStrictEqual(car.commands(), ['2F0201', '2F0202']);

    /* the controller from FrontCCU: turn and push */
    const turn = (knob, push, seq, tilt) => dial({ frontRotaryEncoderOperation: knob, frontRotaryEncoderPushButton: push || 'KEINE_BETAETIGUNG',
        frontSequenceNumberOperatingElement: seq || 0, frontRotaryEncoderDeflection: tilt || 'MITTELSTELLUNG' });
    turn(65534);
    turn(0);                                                    // over the counter's end: shows where it is
    assert.strictEqual(screen().focus, NAMES.indexOf('flap'));
    turn(2);
    assert.strictEqual(screen().focus, 3);
    turn(1);
    turn(1, 'DREHGEBER_KURZ_GEDRUECKT', 1); turn(1, 'DREHGEBER_KURZ_GEDRUECKT', 1); turn(1);
    assert.deepStrictEqual([screen().section, screen().focus], ['cooling', 4], 'a push opens the section and goes to its choices');
    turn(2);
    turn(2, 1, 2); turn(2, 0, 2);
    await until('cooling on', () => app._dme.cooling.value === 1 && !app._dme.busy);
    turn(2, 0, 2, 'SUED_KURZ_GEDRUECKT'); turn(2);
    assert.strictEqual(screen().focus, 5, 'nothing below');

    /* the HMI's own focus over the buttons: FrontCCU stands down */
    byName.mhdEmbed0.emit('focus', { value: true });
    assert.strictEqual(screen().focus, 0);
    byName.mhdEmbed0.emit('action', {});
    hmi.rhmi.emit('userEvent', { eventType: 'ACTION', sourceId: byName.mhdEmbed0.getId() });
    assert.strictEqual(screen().section, 'map');
    turn(9);
    assert.strictEqual(screen().focus, 0);
    hmi.rhmi.emit('userEvent', { eventType: 'FOCUS', sourceId: byName.mhdEmbed6.getId(), parameterMap: { 0: true } });
    byName.mhdEmbed6.emit('action', {});
    await until('map 3', () => app._dme.map.value === 2 && !app._dme.busy);
    await until('the buttons', () => text('mhdEmbed6') === 'MAP 3' && byName.mhdEmbed8.shown === false && byName.mhdEmbed7.shown === true);

    /* a name: the keyboard shows over the page, then the page comes back */
    r.tap(LEFT, row(3));
    hmi.typed = 'Stock';
    r.tap(RIGHT, row(0));
    await until('hidden for the keyboard', () => !r.shown);
    await until('the page back', () => r.shown);
    assert.deepStrictEqual(saved().names, ['Stock', '', '', '']);
    assert.strictEqual(app._model().status.text, 'Saved: map 1 is now Stock.');
    assert(status.indexOf('inactive') < 0, 'the keyboard is not leaving the app');
    r.tap(LEFT, row(0));
    await until('its name', () => text('mhdEmbed4') === 'STOCK');

    /* the renderer goes (an update of it): the list; and back */
    await r.stop();
    await until('the list', () => hmi.at === STATE && hmi.entry === STATE);
    await until('its map', () => byName.mhdMap.closed === 'Map 3' && byName.mhdMap.items[0] === 'Stock');
    r.modes = 1; r.controller = true;                           // the HMI has no template now: a layer, with the controller
    await r.listen();
    await until('the layer', () => hmi.at === LAYER && r.shown && r.frames > 0, 6000);
    assert.deepStrictEqual([r.mode, r.grab], [1, 1]);
    assert(Math.abs(r.place.scale - Math.min(1820 / W, 638 / H)) < 1e-6);
    r.ccu(1, 10, 0, 0); r.ccu(2, 11, 0, 0); r.ccu(3, 12, 0, 0);
    await until('the focus', () => screen().focus === 1);
    r.ccu(4, 12, 0, 4); r.ccu(5, 12, 0, 0);
    await until('across', () => screen().focus === 6);
    r.ccu(6, 10, 0, 0); r.ccu(7, 10, 1, 0); r.ccu(8, 10, 0, 0);
    await until('map 1', () => car.map === 0 && !app._dme.busy);
    /* an HMI pop-up over a layer: nothing of ours in its way */
    byName[LAYER].emit('focus', { focus: false });
    await until('out of the way', () => !r.shown && r.claims === 0 && r.grab === 0);
    byName[LAYER].emit('focus', { focus: true });
    await until('back', () => r.shown && r.claims === 1);

    /* left */
    hmi.show(null);
    await until('hidden', () => !r.shown && status[status.length - 1] === 'inactive');
    await sleep(100);
    const n = car.sent.length, f = r.frames;
    await sleep(5500);
    assert.deepStrictEqual([car.sent.length, r.frames], [n, f], 'nothing from the background');
    assert.deepStrictEqual(car.commands(), ['2F0201', '2F0202', '2F0301', '2F0102', '2F0100']);
    await end();
    await r.stop();
    assert.strictEqual(car.sent.length, n, 'nothing undone at the end');
    assert.deepStrictEqual([car.flap, car.cooling, car.map], [2, 1, 0]);
    assert.deepStrictEqual(logs.filter((l) => /^error|render failed|TypeError|lacks/.test(l)), []);
    clean();
    console.log('screen: ' + pages + ' pages and all checks pass');
    process.exit(0);
})().catch((e) => { console.error(e); console.error(logs.slice(-40).join('\n')); process.exit(1); });
