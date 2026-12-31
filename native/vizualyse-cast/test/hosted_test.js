// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* The cluster map inside another app's cluster theme (src/hosted.js, and
 * server.js's placeVideo / setMapHost with a stub renderer).
 *   node test/hosted_test.js */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const hosted = require('../src/hosted.js');
let failed = 0;
function ok(name, cond) { console.log((cond ? 'ok   ' : 'FAIL ') + name); if (!cond) failed++; }

/* ---- the geometry ---- */
const PERF = [{ x: 0, y: 0, w: 1088, h: 480 }, 1088, 480], PLAIN = [{ x: 52, y: 0, w: 984, h: 480 }, 984, 480];
const wing = { into: 'panel', shown: 1, x: 0, y: 60, w: 967, h: 536, src_x: 166, src_y: 8, src_w: 832, src_h: 460 };
let p = hosted.place(wing, ...PERF);
ok('the whole part is there: its pixels, over the whole place', p.crop.x === 166 && p.crop.y === 8 && p.crop.w === 832 && p.crop.h === 460 && p.vw === 832 && p.vh === 460 && p.x === 0 && p.y === 60 && p.w === 967 && p.h === 536);
p = hosted.place(wing, ...PLAIN);
ok('the plain mode\'s narrower picture: the same place, from its own pixels', p.crop.x === 114 && p.crop.w === 832 && p.x === 0 && p.w === 967);
p = hosted.place({ into: 'panel', x: 200, y: 97, w: 1520, h: 531, src_x: 0, src_y: 60, src_w: 1088, src_h: 380 }, ...PLAIN);
ok('a part wider than the picture: only where the picture is, not stretched', p.crop.x === 0 && p.crop.w === 984 && p.x === 200 + Math.round(52 * 1520 / 1088) && Math.abs(p.w - 984 * 1520 / 1088) < 2);
ok('no part named: all of it', hosted.place({ into: 'panel', x: 0, y: 0, w: 1088, h: 480 }, ...PERF).crop.w === 1088);
ok('shown nowhere: no layer', hosted.place(Object.assign({}, wing, { shown: 0 }), ...PERF).hidden === true);
ok('not hosted, a part beside the picture, one too small: its own slot', hosted.place(null, ...PERF) === null && hosted.place({ into: '' }, ...PERF) === null &&
    hosted.place(Object.assign({}, wing, { src_x: 1040, src_w: 48 }), ...PLAIN) === null && hosted.place(Object.assign({}, wing, { src_w: 40 }), ...PERF) === null);
let bad = 0;
for (let i = 0; i < 4000; i++) {
    const r = (a, b) => a + Math.floor(Math.random() * (b - a)), h = { into: 'panel', x: r(0, 900), y: r(0, 300), w: r(64, 1000), h: r(32, 400), src_x: r(0, 900), src_y: r(0, 400), src_w: r(64, 1000), src_h: r(32, 480) };
    const g = i % 2 ? PERF : PLAIN, q = hosted.place(h, ...g);
    if (q && (q.crop.x % 2 || q.crop.y % 2 || q.vw % 4 || q.vh % 4 || q.crop.x + q.vw > g[1] || q.crop.y + q.vh > g[2] || q.x < h.x || q.y < h.y || q.x + q.w > h.x + h.w || q.y + q.h > h.y + h.h)) bad++;
}
ok('4000 places at random: always whole chroma, a size the renderer takes, inside the picture and the place', bad === 0);

/* the cut, against one made pixel by pixel */
const W = 24, H = 16, whole = Buffer.alloc(W * H * 3 / 2);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) whole[y * W + x] = (y * W + x) % 251;
for (let y = 0; y < H / 2; y++) for (let x = 0; x < W / 2; x++) { whole[W * H + y * W + x] = 100 + x + y; whole[W * H + y * W + W / 2 + x] = 200 - x - y; }
const c = { x: 6, y: 4, w: 12, h: 8 }, out = hosted.cut(whole, W, H, c, Buffer.alloc(c.w * c.h * 3 / 2));
let same = true;
for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) same = same && out[y * c.w + x] === whole[(y + c.y) * W + x + c.x];
for (let y = 0; y < c.h / 2; y++) for (let x = 0; x < c.w / 2; x++) same = same && out[c.w * c.h + y * c.w + x] === 100 + x + 3 + y + 2 && out[c.w * c.h + y * c.w + c.w / 2 + x] === 200 - x - 3 - y - 2;
ok('the cut: the same brightness and colours as in the whole picture', same);

/* ---- server.js ---- */
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
const a = src.indexOf('/* ---- the cluster map in a cluster theme'), b = src.indexOf("/* The largest rect of w:h inside");
if (a < 0 || b < 0) throw new Error('server.js has no hosted block');
const X = { hosted, Buffer, player: null, made: [], drops: [], frames: [], cards: 0, log() {}, syncTurnCard() { X.cards++; } };
let ref = 0;
X.cr = { video: (o) => { X.made.push(Object.assign({ ref: ++ref }, o)); return ref; }, drop: (r) => X.drops.push(r), frame: (r, px, id) => X.frames.push([r, px.length, id]) };
vm.createContext(X); vm.runInContext(src.slice(a, b), X);
const run = (js) => vm.runInContext(js, X);
X.pl = { frames: 0, home: { target: 'map', z: 1, contend: true, prewarm: true, yield: false, map_updates: true, x: 0, y: 0, w: 1088, h: 480, vw: 1088, vh: 480, fps: 30 } };
X.player = X.pl; X.full = Buffer.alloc(1088 * 480 * 3 / 2, 9); X.wing = Object.assign({}, wing);
const lastMade = () => X.made[X.made.length - 1], lastFrame = () => X.frames[X.frames.length - 1];
run('placeVideo(pl); showFrame(pl, full)');
ok('no theme: the map on its own slot, as before', lastMade().target === 'map' && lastMade().contend === true && lastMade().hosted === undefined && lastFrame()[1] === 783360 && X.pl.frames === 1);
run('setMapHost(wing)');
ok('a theme hosts it: the old layer gone, a new one on the panel marked as the hosted map', X.drops.length === 1 && lastMade().target === 'panel' && lastMade().hosted === 'map' && lastMade().w === 967 && lastMade().vw === 832 &&
    lastMade().contend === false && lastMade().prewarm === false && lastMade().map_updates === true);
ok('... the last picture there at once (a still map sends none), only its part, not counted twice', lastFrame()[0] === lastMade().ref && lastFrame()[1] === 832 * 460 * 1.5 && X.pl.frames === 1);
let n = X.made.length;
run('setMapHost(Object.assign({}, wing))');
ok('... said again: nothing made anew', X.made.length === n);
run('setMapHost(Object.assign({}, wing, { shown: 0 })); showFrame(pl, full)');
ok('another of the theme\'s pages: no layer at all, the pictures still counted', X.made.length === n && X.pl.video === null && X.pl.frames === 2 && lastFrame()[2] === 1);
run('setMapHost(wing)');
ok('the map\'s page again: in the theme again, with the newest picture', lastMade().target === 'panel' && lastFrame()[2] === 2);
run('hostRefused = hostKey(mapHost); placeVideo(player)');
ok('the place refused: its own slot rather than nowhere', lastMade().target === 'map' && run('mapHosted()') === false);
run('setMapHost(null)'); n = X.made.length; run('setMapHost({ into: "" })');
ok('the theme gone: its own slot; said twice, once', lastMade().target === 'map' && X.made.length === n);
X.pl2 = { frames: 0, home: Object.assign({}, X.pl.home, { target: 'hud' }) }; X.player = X.pl2; n = X.made.length;
run('setMapHost(wing); placeVideo(pl2)');
ok('the picture on the HUD: left where it is', lastMade().target === 'hud' && X.made.length === n + 1);
console.log(failed ? failed + ' FAILED' : 'all hosted map tests passed');
process.exit(failed ? 1 : 0);
