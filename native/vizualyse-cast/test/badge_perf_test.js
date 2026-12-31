// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* The car's badge and the experimental performance mode's recovery
 * (src/server.js), off the car: their functions run with a stub renderer,
 * hook111 and player, on a clock the test sets.
 *
 *   node test/badge_perf_test.js
 *
 * Covers: the badge's route decision from cluster-render's slot table (no
 * report, no box, the box parked, the box shown, held through a re-map gap,
 * released once it is gone, 0x103, the option off); the stalled-ffmpeg
 * watchdog (kills once, not again within 20 s, never while frames flow); the
 * map's retake (after 20 s behind the stock map, at most once a minute and 3
 * times, reset once shown; never for a lock, a refusal, the map giving way
 * to a pop-up or BMW's assisted driving view, or the HUD); the picked
 * CarPlay output started again (hook111 ready, every 5 s at most, not while
 * paused, not after a Stop, not with the mode off). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
function cut(a, b) {
    const i = src.indexOf(a), j = src.indexOf(b, i);
    if (i < 0 || j < 0) throw new Error('server.js has no "' + a + '" ... "' + b + '"');
    return src.slice(i, j);
}
const code = cut('/* ---- the cluster map in a cluster theme', "/* The largest rect of w:h inside") +
    cut('const BOX = 0x1000310', 'function saveSettings') +
    cut("/* Cast's layers on the map take the hold", "/* The iDrive app's commands over the control socket");

let failed = 0;
function ok(name, cond) { console.log((cond ? 'ok   ' : 'FAIL ') + name); if (!cond) failed++; }

function ctx() {
    const c = {
        settings: { showBadge: true, perfMode: true, enabled: true, carplayResume: 'map' },
        player: null, paused: null, restartTimer: null, stopping: false, qrLayer: null,
        sets: [], logs: [], drops: [], videos: [], kills: [], plays: [], now: 0,
        hook: { ready: true, streaming: true, frames: 0 },
    };
    Object.assign(c, {
        saveSettings() {}, log: (l) => c.logs.push(l),
        o0: (p) => ({ target: p.layerOpts ? p.layerOpts.target : 'map' }),
        cr: { ready: true, alwaysPacked: true, set: (r, o) => c.sets.push([r, o]), status() {}, drop: (r) => c.drops.push(r),
            video: (o) => { c.videos.push(Object.assign({}, o)); return 100 + c.videos.length; } },
        carplay: { state: () => c.hook },
        play: (o) => c.plays.push(o), carplayOpts: (out) => ({ source: 'carplay', output: out }),
        /* the compact turn card's block sits in the same part of server.js */
        TurnCard: class extends require('events') { running() { return false; } start() {} stop() {} }, TURNCARD: '/x', MAP_YIELD: false,
        Date: { now: () => c.now }, console: console, process: { env: {}, hrtime: process.hrtime }, setTimeout: setTimeout, clearTimeout: clearTimeout, Buffer: Buffer, hosted: require('../src/hosted.js'),
    });
    vm.createContext(c);
    vm.runInContext(code, c);
    return c;
}
const run = (c, js) => vm.runInContext(js, c);
const report = (c, rows) => run(c, 'onRenderStatus(' + JSON.stringify('upload: x\n' + rows.join('\n') + '\n') + ')');
const BOX = (m) => '0x1000310 class 0 map ' + m;

/* ---- the badge ---- */
let c = ctx(); c.now = 1000;
c.player = { video: 7, layerOpts: { target: 'map' }, home: { target: 'map' } };
report(c, ['slot 0x100 status 2: 0x10004f0 class 0 map 1']);
ok('no report of the badge slot: held (as cluster-render would)', run(c, 'badge.hold') === true);
report(c, ['slot 0x105 status 0: 0x0 class 0 map 0']);
ok('no box: released, the map layer sent guide_hold 0 (the badge shows)',
    run(c, 'badge.hold') === false && c.sets.some((s) => s[0] === 7 && s[1].guide_hold === false));
report(c, ['slot 0x105 status 2: ' + BOX(3)]);
ok('the box parked (map 3), not held: no route, the badge stays', run(c, 'badge.hold') === false);
report(c, ['slot 0x105 status 2: ' + BOX(1)]);
ok('the box shown (map 1): a route, held (the map over the badge, never BMW\'s box)',
    run(c, 'badge.hold') === true && c.sets[c.sets.length - 1][1].guide_hold === true);
c.now = 3000; report(c, ['slot 0x105 status 2: 0x10004f1 class 0 map 1, ' + BOX(3)]);
ok('held, the box parked behind ours: stays held', run(c, 'badge.hold') === true);
c.now = 4000; report(c, ['slot 0x105 status 2: 0x10004f1 class 0 map 1']);
c.now = 8000; report(c, ['slot 0x105 status 2: 0x10004f1 class 0 map 1']);
ok('the box gone 4 s: still held (a re-map gap)', run(c, 'badge.hold') === true);
c.now = 9100; report(c, ['slot 0x105 status 2: 0x10004f1 class 0 map 1']);
ok('the box gone 5 s: the route over, released (the badge back)', run(c, 'badge.hold') === false);
report(c, ['slot 0x103 status 2: ' + BOX(2)]);
ok('the box in 0x103 (other cars): held too', run(c, 'badge.hold') === true);
c.settings.showBadge = false;
ok('the option off: Cast always lets cluster-render hold (as before)', run(c, 'guideHold()') === true);

/* ---- the stalled-ffmpeg watchdog ---- */
c = ctx();
c.player = { perf: true, started: 0, frames: 100, ff: { kill: (s) => c.kills.push(s) }, video: 7, layerOpts: { target: 'map', guide_hold: true }, home: { target: 'map', guide_hold: true } };
c.hook.frames = 1000; run(c, 'perfTick(10000)');
c.hook.frames = 1100; run(c, 'perfTick(15000)');
ok('the phone\'s frames come, ours don\'t for 5 s: ffmpeg killed once (its exit starts it again)', c.kills.length === 1);
c.hook.frames = 1200; run(c, 'perfTick(20000)');
ok('... not again within 20 s', c.kills.length === 1);
c.player.frames = 300; c.hook.frames = 1300; run(c, 'perfTick(41000)');
c.player.frames = 400; c.hook.frames = 1400; run(c, 'perfTick(46000)');
ok('frames flowing: no kill', c.kills.length === 1);

/* ---- the map's retake ---- */
function retakeCtx(target) {
    const r = ctx();
    r.player = { perf: true, started: 0, frames: 0, ff: { kill() {} }, video: 7, layerOpts: { target: target || 'map', guide_hold: true }, home: { target: target || 'map', guide_hold: true }, wd: { at: 1e12 } };
    return r;
}
const map = (r, state, holder, reason, since) => run(r, 'Object.assign(mapTarget, ' + JSON.stringify({ state, holder, reason, since }) + ')');
c = retakeCtx();
map(c, 'parked', 'stock', 'parked behind stock', 0);
run(c, 'perfTick(19000)');
ok('parked behind the stock map 19 s: left to cluster-render', c.videos.length === 0);
run(c, 'perfTick(21000)');
ok('... 21 s: the layer made again (as a Cluster press)', c.videos.length === 1 && c.drops[0] === 7 && c.player.video === 101);
run(c, 'perfTick(45000)');
ok('... not again within a minute', c.videos.length === 1);
run(c, 'perfTick(82000)'); run(c, 'perfTick(143000)'); run(c, 'perfTick(204000)');
ok('... at most 3 in a row while the map never shows', c.videos.length === 3);
map(c, 'shown', 'none', '', 210000); run(c, 'perfTick(221000)');
map(c, 'parked', 'stock', 'parked behind stock', 230000); run(c, 'perfTick(251000)');
ok('... shown 10 s resets the count: asked for again later', c.videos.length === 4);
c = retakeCtx();
map(c, 'waiting', 'stock', 'slot in use', 0); run(c, 'perfTick(25000)');
ok('waiting while the stock map holds the slot ("slot in use") 25 s: made again', c.videos.length === 1);
[['waiting', 'stock', 'slot locked', 'a slot lock (a warning, a door)'],
    ['waiting', 'none', 'refused: x', 'a refusal'],
    ['waiting', 'stock', 'a stock pop-up shows in its place', 'the map giving way to a pop-up or BMW\'s assisted driving view (cluster-render 0.9)']]
    .forEach((w) => {
        const r = retakeCtx();
        map(r, w[0], w[1], w[2], 0); run(r, 'perfTick(100000)'); run(r, 'perfTick(200000)');
        ok(w[3] + ': never made again', r.videos.length === 0);
    });
c = retakeCtx('hud');
map(c, 'parked', 'stock', 'parked behind stock', 0); run(c, 'perfTick(300000)');
ok('the HUD: never made again (it gives way to calls)', c.videos.length === 0);

/* ---- the picked CarPlay output, again by itself ---- */
c = ctx();
run(c, 'perfTick(10000)');
ok('nothing playing, hook111 ready: the picked output starts by itself', c.plays.length === 1 && c.plays[0].output === 'map');
run(c, 'perfTick(12000)');
ok('... tried at most every 5 s', c.plays.length === 1);
c.hook.ready = false; run(c, 'perfTick(20000)');
ok('hook111 not ready: waits', c.plays.length === 1);
c.hook.ready = true; c.paused = {}; run(c, 'perfTick(30000)');
ok('paused for another tool: left paused', c.plays.length === 1);
c.paused = null; c.settings.carplayResume = null; run(c, 'perfTick(40000)');
ok('after a Stop (nothing to resume): nothing starts', c.plays.length === 1);
c.settings.carplayResume = 'hud'; c.settings.perfMode = false; run(c, 'perfTick(50000)');
ok('the mode off: nothing starts by itself', c.plays.length === 1);

/* ---- what the mode asks of the renderer ---- */
ok('the mode\'s layers: fresh_ms (100 ms); the map cluster-render 0.10\'s map path (map_updates, never always_packed, which turns its dictionary off); the HUD always_packed as before',
    /if \(perf\) p\.layerOpts\.fresh_ms = PERF_FRESH_MS;/.test(src) && /PERF_FRESH_MS = 100\b/.test(src) &&
    /if \(fr && fr\.mapUpdates\) p\.layerOpts\.map_updates = true;\s*else if \(perf && o\.h % 4 === 0\) p\.layerOpts\.always_packed = true;/.test(src));

ok('the cluster map never gives way to BMW\'s assisted driving view: yield 0 on the map\'s video and QR layers, the HUD as before',
    /const MAP_YIELD = false;/.test(src) && /if \(o\.target === 'map'\) p\.layerOpts\.yield = MAP_YIELD;/.test(src) &&
    /qrLayer = cr\.image\(\{ target: 'map',[^}]*yield: MAP_YIELD/.test(src));
const sa = require(path.join(__dirname, '..', 'src', 'carplay_screen.js')).safeAreaFor('map');
ok('the app\'s own directions card at the top, with room for a theme\'s mark above it (0.5.0): the safe area 340x411 from y 44',
    sa && sa.y === 44 && sa.h === 411 && sa.w === 340 && sa.x === 322);

{   /* the pictures' rate, for the list and the phone page */
    const r = ctx();
    run(r, 'var pl = { };');
    for (let t = 0; t <= 10000; t += 62.5) { r.now = t; run(r, 'noteFrame(pl, ' + (t >= 5000 && t < 5062 ? t + 40 : t) + ')'); }
    ok('the pictures\' rate over 10 s: 16 a second, the longest wait 103 ms', run(r, 'frameRate(pl, 10000).fps') === 16 && Math.round(run(r, 'frameRate(pl, 10000).gap')) === 103);
    ok('... not told once it is old, or without a picture', run(r, 'frameRate(pl, 40000)') === null && run(r, 'frameRate(null, 0)') === null);
}
console.log(failed ? failed + ' FAILED' : 'all badge and performance mode tests passed');
process.exit(failed ? 1 : 0);
