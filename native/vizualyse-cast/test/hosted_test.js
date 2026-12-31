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

/* ---- a place higher than the picture (0.5.2) ---- */
const tall = { into: 'panel', shown: 1, x: 1279, y: 92, w: 563, h: 486, src_x: 238, src_y: 0, src_w: 640, src_h: 480, layout: 'm340i-grow46/map' };
ok('a place says how much it is higher, racing or not; nothing else is taken for it', [hosted.grown(tall), hosted.grown(Object.assign({}, tall, { layout: 'm340i-grow46/race' }))].every((g) => g.top === 52 && g.bottom === 20) && hosted.racing(Object.assign({}, tall, { layout: 'm340i-grow46/race' })) &&
    ['', 'm340i-cluster/race', 'grow46', 'x/grow46', 'x-grow/map'].every((l) => hosted.grown(Object.assign({}, tall, { layout: l })) === null) && hosted.grown(Object.assign({}, tall, { h: 422 })) === null && hosted.grown(Object.assign({}, tall, { h: 2000 })) === null);
[PERF, PLAIN].forEach((g, i) => { p = hosted.place(tall, ...g); ok('... the picture where it was, in its own shape, the rows round it' + (i ? ' (the plain mode)' : ''), p.crop.w === 640 && p.crop.h === 480 && p.vw === 640 && p.vh === 552 && p.x === 1279 && p.y === 92 && p.w === 563 && Math.abs(p.h - 486) <= 1 && p.y + p.h <= 578 && Math.abs(p.y + p.grow.top * p.h / p.vh - 138) < 1); });
{
    const ww = 1088, hh = 480, src = Buffer.alloc(ww * hh * 3 / 2), at = hosted.place(tall, ...PERF), c = at.crop, g = at.grow;
    for (let y = 0; y < hh; y++) for (let x = 0; x < ww; x++) src[y * ww + x] = 60 + (x >> 3) % 90 + (y >> 2);
    for (let i = ww * hh; i < src.length; i++) src[i] = 100 + (i % 50);
    const out2 = hosted.cut(src, ww, hh, c, Buffer.alloc(at.vw * at.vh * 3 / 2, 255), g), plain = hosted.cut(src, ww, hh, c, Buffer.alloc(c.w * c.h * 3 / 2));
    let mid = true, up = 0, dn = 0, tone = true, jump = 0;
    for (let y = 8; y < 472; y++) for (let x = 0; x < 640; x++) mid = mid && out2[(g.top + y) * 640 + x] === plain[y * 640 + x];
    for (let y = 4; y < 236; y++) for (let x = 0; x < 640; x++) mid = mid && out2[640 * 552 + (g.top / 2 + y) * 640 + x] === plain[640 * 480 + y * 640 + x];
    const mean = (y) => { let n = 0; for (let x = 0; x < 640; x++) n += out2[y * 640 + x]; return n / 640; };
    for (let y = 1; y <= g.top; y++) if (mean(y) >= mean(y - 1) - 0.5) up++;
    for (let y = 532; y < 551; y++) if (mean(y + 1) <= mean(y) + 0.5) dn++;
    for (let i = 640 * 552; i < 640 * 552 + 640 * g.top / 2; i++) tone = tone && out2[i] >= 96 && out2[i] <= 156;
    for (let y = 1; y < 552; y++) jump = Math.max(jump, Math.abs(mean(y) - mean(y - 1)));
    ok('... the picture itself untouched but for a soft seam; the rows darker outwards, their colours with them, no step anywhere', mid && up === g.top && dn === 19 && tone && jump < 3);
    ok('... what a picture costs is counted without them', hosted.cost(null, out2, 640, 552, true, g) === 153600 && hosted.cost(out2, Buffer.from(out2), 640, 552, true, g) === 0);
}
/* ---- server.js ---- */
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
const a = src.indexOf('/* ---- the cluster map in a cluster theme'), b = src.indexOf("/* The largest rect of w:h inside");
if (a < 0 || b < 0) throw new Error('server.js has no hosted block');
let clock = 1000;       // ms, moved by hand
const timers = [];
const X = { hosted, Buffer, process: { hrtime: () => [Math.floor(clock / 1000), (clock % 1000) * 1e6] }, setTimeout: (f, ms) => { const t = { f, at: clock + ms }; timers.push(t); return t; }, clearTimeout: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); }, player: null, made: [], drops: [], frames: [], cards: 0, log() {}, syncTurnCard() { X.cards++; } };
let ref = 0;
const pass = (ms) => { const end = clock + ms; for (;;) { const t = timers.filter((x) => x.at <= end).sort((q, r) => q.at - r.at)[0]; if (!t) break; clock = Math.max(clock, t.at); timers.splice(timers.indexOf(t), 1); t.f(); } clock = end; };
X.cr = { alwaysPacked: true, video: (o) => { X.made.push(Object.assign({ ref: ++ref }, o)); return ref; }, drop: (r) => X.drops.push(r), frame: (r, px, id) => X.frames.push([r, px.length, id]) };
vm.createContext(X); vm.runInContext(src.slice(a, b), X);
const run = (js) => vm.runInContext(js, X);
X.pl = { frames: 0, home: { target: 'map', z: 1, contend: true, prewarm: true, yield: false, map_updates: true, x: 0, y: 0, w: 1088, h: 480, vw: 1088, vh: 480, fps: 30 } };
X.player = X.pl; X.full = Buffer.alloc(1088 * 480 * 3 / 2, 9); X.wing = Object.assign({}, wing);
const lastMade = () => X.made[X.made.length - 1], lastFrame = () => X.frames[X.frames.length - 1];
run('placeVideo(pl); showFrame(pl, full)');
ok('no theme: the map on its own slot, as before', lastMade().target === 'map' && lastMade().contend === true && lastMade().hosted === undefined && lastFrame()[1] === 783360 && X.pl.frames === 1);
run('setMapHost(wing)');
ok('a theme hosts it: the old layer gone, a new one on the panel marked as the hosted map', X.drops.length === 1 && lastMade().target === 'panel' && lastMade().hosted === 'map' && lastMade().w === 967 && lastMade().vw === 832 &&
    lastMade().contend === false && lastMade().prewarm === false);
ok('... every write packed there, and not on its own slot', lastMade().always_packed === true && lastMade().map_updates === undefined && X.made[0].always_packed === undefined && X.made[0].map_updates === true);
ok('... the last picture there at once (a still map sends none), only its part, not counted twice', lastFrame()[0] === lastMade().ref && lastFrame()[1] === 832 * 460 * 1.5 && X.pl.frames === 1);
let n = X.made.length;
run('setMapHost(Object.assign({}, wing))');
ok('... said again: nothing made anew', X.made.length === n);
pass(1000);
run('setMapHost(Object.assign({}, wing, { shown: 0 })); showFrame(pl, full)');
ok('another of the theme\'s pages: no layer at all, the pictures still counted', X.made.length === n && X.pl.video === null && X.pl.frames === 2 && lastFrame()[2] === 1);
run('setMapHost(wing)');
ok('the map\'s page again: in the theme again, with the newest picture', lastMade().target === 'panel' && lastFrame()[2] === 2);
run('hostRefused = hostKey(mapHost); placeVideo(player)');
ok('the place refused: its own slot rather than nowhere', lastMade().target === 'map' && run('mapHosted()') === false);
X.tall = tall; run('setMapHost(tall)');
ok('a higher place: a layer as high, the last picture with its rows at once; the word that the revs race makes nothing anew', lastMade().vh === 552 && lastMade().h >= 485 && lastFrame()[1] === 640 * 552 * 1.5 && (() => { const m = X.made.length; run('setMapHost(Object.assign({}, tall, { layout: "m340i-grow46/race" }))'); return X.made.length === m && X.pl.flow.race === true; })());
run('setMapHost(null)'); n = X.made.length; run('setMapHost({ into: "" })');
ok('the theme gone: its own slot; said twice, once', lastMade().target === 'map' && X.made.length === n);
X.pl2 = { frames: 0, home: Object.assign({}, X.pl.home, { target: 'hud' }) }; X.player = X.pl2; n = X.made.length;
run('setMapHost(wing); placeVideo(pl2)');
ok('the picture on the HUD: left where it is', lastMade().target === 'hud' && X.made.length === n + 1);

/* ---- the way to the display shared with the theme's pointers (0.5.1) ---- */
ok('a theme whose revs race says so in the place\'s layout, any theme; nothing else is taken for it', hosted.racing({ into: 'panel', layout: 'm340i-cluster/race' }) && !hosted.racing({ into: 'panel', layout: 'm340i-cluster/map' }) &&
    !hosted.racing({ into: 'panel' }) && !hosted.racing({ into: '', layout: 'a/race' }) && !hosted.racing(null));
const A = Buffer.alloc(640 * 480 * 3 / 2, 5), B = Buffer.from(A);
ok('the same picture costs nothing, the first all of it', hosted.cost(A, B, 640, 480, true) === 0 && hosted.cost(null, B, 640, 480, true) === 153600 && hosted.cost(null, B, 640, 480, false) === 460800);
B[640 * 100 + 70] = 9;
ok('a change costs its piece', hosted.cost(A, B, 640, 480, true) === 64 * 4 / 2);
/* pictures at 30 a second for 10 s: scrolling (all of it new), standing, and with the revs racing */
const drive = (moving, race, rate) => {
    X.frames.length = 0; clock += 5000; timers.length = 0;
    X.pl = { frames: 0, home: X.pl.home }; X.player = X.pl;
    run('mapHost = null; hostRefused = null');
    X.host = Object.assign({}, { into: 'panel', shown: 1, x: 1286, y: 138, w: 563, h: 422, src_x: 262, src_y: 0, src_w: 640, src_h: 480 }, race ? { layout: 't/race' } : {});
    run('setMapHost(host)');
    let bytes = 0; const cr = X.cr.frame, t0 = clock; X.cr.frame = (r, px, id) => { bytes += 153600; X.frames.push([r, px.length, id]); };
    for (let i = 0; i < 10 * rate; i++) { if (moving) X.full = Buffer.alloc(783360, i % 250); X.full[5] = 1; run('showFrame(pl, full)'); pass(1000 / rate); }
    X.cr.frame = cr;
    return { fps: X.frames.length / (clock - t0) * 1000, mb: bytes / (clock - t0) / 1000 };
};
let d = drive(true, false, 30);
ok('a map that scrolls: as many pictures as fit beside the pointers (' + d.fps.toFixed(1) + ' a second, ' + d.mb.toFixed(2) + ' MB/s)', d.fps > 18 && d.fps < 21 && d.mb < 3.2);
d = drive(false, false, 30);
ok('one that stands or moves a little: all its pictures (' + d.fps.toFixed(1) + ' a second)', d.fps > 29);
d = drive(true, true, 30);
ok('the revs race: a picture now and then (' + d.fps.toFixed(1) + ' a second, ' + d.mb.toFixed(2) + ' MB/s)', d.fps > 2 && d.fps < 3 && d.mb < 0.45);
pass(500); n = X.made.length; X.full = Buffer.alloc(783360, 76); run('showFrame(pl, full)'); const f0 = X.frames.length;
X.full = Buffer.alloc(783360, 77); run('showFrame(pl, full)');
run('setMapHost(Object.assign({}, host, { layout: "" }))'); pass(5);
ok('... over: the newest picture at once, on the same layer', X.made.length === n && X.frames.length === f0 + 1 && X.pl.flow.race === false);
run('setMapHost(host)');
ok('... and again: no layer made anew', X.made.length === n && X.pl.flow.race === true);
X.frames.length = 0; X.full = Buffer.alloc(783360, 78); run('showFrame(pl, full)'); const held = X.frames.length; pass(450);
ok('the last picture before the map stands still is shown, late rather than never', held === 0 && X.frames.length === 1 && X.pl.cutSent[0] === 78);
X.full = Buffer.alloc(783360, 79); run('showFrame(pl, full)'); X.frames.length = 0; X.pl.partial = true; pass(450);
ok('... but not one that is half overwritten by the next', X.frames.length === 0);
run('setMapHost(null)'); X.pl.partial = false; X.frames.length = 0;
for (let i = 0; i < 30; i++) { run('showFrame(pl, full)'); pass(33); }
ok('on its own slot: every picture, as before', X.frames.length === 30 && X.pl.flow === null);

console.log(failed ? failed + ' FAILED' : 'all hosted map tests passed');
process.exit(failed ? 1 : 0);
