// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* The compact turn card off the car: src/turncard.js against a stand-in
 * for cast-turncard (test/fake_turncard.js), then server.js's card logic
 * (its "The compact turn card" block and sceneOpts) on a stub renderer, with
 * a clock the test sets.
 *
 *   node test/turncard_test.js
 *
 * Covers: ready, state and a card split over writes; an error and garbled
 * output end it, and why; a stop is told apart from a failure. The server:
 * the reader only with the compact card chosen and the CarPlay map on the
 * cluster (not the HUD), kept through ffmpeg's restart gap; the phone's own
 * cards until the reader runs, while the cluster's view keeps no route box
 * (Off, Assisted Driving View), and whenever there is no card to show;
 * the map alone asked of the phone only while the compact card stands in;
 * the card at the bottom (x 364, y 418) with the badge's hold; a failed
 * reader tried again after 15 s, doubling, a stopped one at once. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const EventEmitter = require('events');
const { TurnCard } = require('../src/turncard.js');

const FAKE = path.join(__dirname, 'fake_turncard.js');
fs.chmodSync(FAKE, 0o755);
let failed = 0;
function ok(name, cond) { console.log((cond ? 'ok   ' : 'FAIL ') + name); if (!cond) failed++; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms) { const end = Date.now() + (ms || 3000); while (Date.now() < end) { if (cond()) return true; await sleep(20); } return cond(); }

async function reader() {
    /* ok: ready, state, a card in pieces, then a stop */
    process.env.FAKE_TC = 'ok';
    let t = new TurnCard(FAKE), ev = [], card = null, down = null;
    t.on('ready', () => ev.push('ready'));
    let stage = null;
    t.on('state', (s) => { stage = s.stage; });
    t.on('state', (s) => ev.push('state ' + s.guiding + ' ' + s.provider + ' ' + s.navView));
    t.on('card', (w, h, px) => { card = { w: w, h: h, px: px }; });
    t.on('down', (why, stopped) => { down = { why: why, stopped: stopped }; });
    t.start(['--compact']);
    await until(() => card);
    ok('the reader: ready, its state (guiding, CarPlay, Map view), then a 360x34 card whole across two writes',
        ev[0] === 'ready' && ev[1] === 'state 1 1 2' && stage && stage.box === 5 && stage.boxSub === null && stage.boxCount === 0 && t.ready && card && card.w === 360 && card.h === 34 &&
        card.px.length === 360 * 34 * 4 && card.px.every((b) => b === 200));
    t.stop();
    await until(() => down);
    ok('stopped: down, told apart from a failure', down && down.stopped === true && !t.running());

    process.env.FAKE_TC = 'error';
    t = new TurnCard(FAKE); down = null;
    t.on('down', (why, stopped) => { down = { why: why, stopped: stopped }; });
    t.start();
    await until(() => down);
    ok('no vsomeip: down with its reason, not ready, a failure', down && /libvsomeip3/.test(down.why) && down.stopped === false && !t.ready);

    process.env.FAKE_TC = 'garbled';
    t = new TurnCard(FAKE); down = null;
    t.on('down', (why) => { down = why; });
    t.start();
    await until(() => down);
    ok('garbled output: it is ended, and says so', down === 'garbled output');

    t = new TurnCard('/nonexistent/cast-turncard'); down = null;
    t.on('down', (why) => { down = why; });
    t.start();
    await until(() => down);
    ok('a missing binary: down, nothing thrown', typeof down === 'string');
}

/* server.js's card block and sceneOpts with stubs */
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
function cut(a, b) {
    const i = src.indexOf(a), j = src.indexOf(b, i);
    if (i < 0 || j < 0) throw new Error('server.js has no "' + a + '" ... "' + b + '"');
    return src.slice(i, j);
}
const code = cut('/* ---- the compact turn card', '/* ---- the experimental performance mode') +
    cut('function sceneOpts(out)', 'function syncScene()');

class FakeLink extends EventEmitter {
    constructor() { super(); this.ready = false; this.proc = false; this.starts = 0; this.stops = 0; }
    running() { return this.proc; }
    start() { this.proc = true; this.starts++; }
    stop() { this.stops++; }
}
function ctx() {
    const c = {
        settings: { cardStyle: 'compact', enabled: true, carplayDirections: true, carplayEta: true, carplayCentre: true, carplayHudAlt: false },
        player: { opts: { source: 'carplay', output: 'map' } }, restartTimer: null, lastPlay: null, stopping: false,
        logs: [], images: [], drops: [], pixels: [], scenes: 0, now: 1000, path: path, process: { env: {} }, there: true, policy: '{"service":"0xFB1B"}', hook: { streaming: true }, MAP_YIELD: false, TURNCARD: '/x', inTheme: false,
    };
    Object.assign(c, {
        carplay: { RUN: '/run/hook111', state: () => c.hook }, fs: { existsSync: (f) => f === '/run/hook111' && c.there,
            readdirSync: () => { if (c.policy === null) throw new Error('ENOENT'); return ['vsomeip_security.json']; }, readFileSync: () => c.policy },
        log: (l) => c.logs.push(l), saveSettings() {}, guideHold: () => true, syncScene: () => { c.scenes++; },
        mapHosted: () => c.inTheme, play() {}, carplayOpts: (o) => ({ source: 'carplay', output: o }), hudAltOn: () => false,
        cr: { image: (o) => { c.images.push(o); return 50 + c.images.length; }, drop: (r) => c.drops.push(r), pixels: (r, rects, px) => c.pixels.push([r, px.length]), set() {} },
        TurnCard: FakeLink, Date: { now: () => c.now }, Math: Math,
    });
    vm.createContext(c);
    vm.runInContext(code, c);
    return c;
}
const run = (c, js) => vm.runInContext(js, c);
const card = Buffer.alloc(360 * 34 * 4, 7);

function server() {
    let c = ctx();
    c.settings.cardStyle = 'phone';
    run(c, 'syncTurnCard()');
    ok('the app\'s own card chosen: no reader, the phone\'s cards', run(c, 'tc.link.starts') === 0 && run(c, 'tc.effective') === false &&
        run(c, 'sceneOpts("map").directions') === true);

    c = ctx();
    run(c, 'syncTurnCard()');
    ok('compact, the CarPlay map on the cluster: the reader starts; the phone\'s cards until it is ready',
        run(c, 'tc.link.starts') === 1 && run(c, 'tc.effective') === false && /starting the reader/.test(run(c, 'cardBlocked(Date.now())')) &&
        run(c, 'sceneOpts("map").directions') === true);
    run(c, 'tc.link.ready = true; tc.link.emit("ready")');
    ok('ready, nothing heard from the car: the phone\'s cards stay', run(c, 'tc.effective') === false && run(c, 'sceneOpts("map").directions') === true &&
        run(c, 'cardBlocked(Date.now())') === 'connecting to the car' && run(c, 'cardBlocked(Date.now() + 20000)') === 'no link to the car n-/- b-/-/- g-/- r-/-/- s0 p1');
    c.now += 20000;
    const say = (c2, st) => { c2.st = st; run(c2, 'tc.link.emit("state", st)'); return run(c2, 'cardBlocked(Date.now())'); };
    const at = (stage, more) => Object.assign({ guiding: 1, provider: 1, navView: 2, screens: 1, stage: Object.assign({ bus: 1, kombi: 1, box: 5, boxSub: 0, boxCount: 12, guide: 7, guideSub: 0 }, stage) }, more);
    ok('a route, no turn in the box: the phone\'s cards stay, and why', say(c, at({})) === 'BMW sent no turn n1/1 b5/0/12 g7/0 r1/1/2 s1 p1' && run(c, 'tc.effective') === false);
    ok('... not on the car\'s network', /^no link to the car n0\/0 b-/.test(say(c, at({ bus: 0, kombi: 0, box: null, boxSub: null, boxCount: 0 }))));
    ok('... the route box\'s service not offered', /^BMW turns not found n1\/1 b-\/-\/0 .* p1$/.test(say(c, at({ box: null, boxSub: null, boxCount: 0 }))));
    ok('... its subscription refused', /^BMW turns refused n1\/1 b5\/7\/0 /.test(say(c, at({ boxSub: 7, boxCount: 0 }))));
    ok('... subscribed, nothing came', /^BMW sent nothing n1\/1 b5\/0\/0 /.test(say(c, at({ boxCount: 0 }))));
    const d = ctx(); d.policy = '{"service":"0xFB1A"}'; run(d, 'syncTurnCard(); tc.link.ready = true; tc.link.emit("ready")'); d.now += 20000;
    ok('... the policy does not name it', /^BMW turns not allowed .* p0$/.test(say(d, at({ box: null, boxSub: null, boxCount: 0 }))));
    ok('... never told to install another CarPlay cluster map', !/0\.1\.7|update/.test(src.slice(src.indexOf('function cardBlocked'), src.indexOf('function syncTurnCard'))));
    c.cardPx = card;
    run(c, 'tc.link.emit("card", 360, 34, cardPx)');
    ok('a card: the compact one stands in, the phone asked for the map alone (both its cards off)',
        run(c, 'tc.effective') === true && c.scenes >= 1 && run(c, 'sceneOpts("map").directions') === false && run(c, 'sceneOpts("map").eta') === false);
    ok('... the HUD\'s scene as before', run(c, 'sceneOpts("hud").directions') === true);
    const img = c.images[0];
    ok('a manoeuvre: the card on the map at the bottom (x 364, y 418, 360x34), over the video, with the badge\'s hold',
        img && img.target === 'map' && img.klass === 'overlay' && img.x === 364 && img.y === 418 && img.w === 360 && img.h === 34 &&
        img.guide_hold === true && img.yield === false && c.pixels.length >= 1 && c.pixels[0][1] === card.length && run(c, 'tc.shown') === true);
    const px0 = c.pixels.length;
    run(c, 'tc.link.emit("card", 360, 34, cardPx)');
    ok('... the next manoeuvre: the same layer, new pixels', c.images.length === 1 && c.pixels.length === px0 + 1);
    run(c, 'tc.link.emit("none")');
    ok('no manoeuvre: the card goes, the map alone a moment longer (a recalculation)', c.drops.length === 1 && run(c, 'tc.shown') === false && run(c, 'tc.effective') === true);
    c.now += 5000; run(c, 'syncTurnCard()');
    ok('... 5 s: the phone\'s own cards again', run(c, 'tc.effective') === false && run(c, 'sceneOpts("map").directions') === true);

    run(c, 'tc.link.emit("state", { guiding: 1, provider: 1, navView: 3 })');
    ok('the cluster\'s view Assisted Driving View: the phone\'s own cards again, and why',
        run(c, 'tc.effective') === false && !!run(c, 'cardBlocked(Date.now())') && run(c, 'sceneOpts("map").directions') === true);
    run(c, 'tc.link.emit("state", { guiding: 1, provider: 1, navView: 0 })');
    ok('... Off: the same', run(c, 'tc.effective') === false && !!run(c, 'cardBlocked(Date.now())'));

    run(c, 'tc.link.emit("card", 360, 34, cardPx)');
    ok('... a card all the same: it stands in', run(c, 'tc.effective') === true);

    /* the reader failing, and stopped */
    c = ctx();
    run(c, 'syncTurnCard(); tc.link.proc = false; tc.link.emit("down", "libvsomeip3.so.3 not loaded", false)');
    ok('the reader fails: the phone\'s own cards, why, tried again in 15 s', run(c, 'tc.effective') === false &&
        /^reader: libvsomeip3/.test(run(c, 'cardBlocked(Date.now())')) && run(c, 'tc.retryAt') === 1000 + 15000 && run(c, 'tc.link.starts') === 1);
    c.now = 15999; run(c, 'syncTurnCard()');
    ok('... not before', run(c, 'tc.link.starts') === 1);
    c.now = 16000; run(c, 'syncTurnCard()');
    ok('... at 15 s', run(c, 'tc.link.starts') === 2);
    run(c, 'tc.link.proc = false; tc.link.emit("down", "libvsomeip3.so.3 not loaded", false)');
    ok('... failing again: 30 s', run(c, 'tc.retryAt') === 16000 + 30000);
    c = ctx();
    run(c, 'syncTurnCard(); tc.link.proc = false; tc.link.emit("down", "stopped", true); syncTurnCard()');
    ok('stopped on purpose (a replay): started again at once, no failure counted', run(c, 'tc.failures') === 0 && run(c, 'tc.link.starts') === 2);

    /* where it runs */
    c = ctx();
    c.player = { opts: { source: 'carplay', output: 'hud' } };
    run(c, 'syncTurnCard()');
    ok('the CarPlay map on the HUD: the reader keeps up with the route, no card', run(c, 'tc.link.starts') === 1 && run(c, 'tc.link.emit("card", 360, 34, null)') !== null && c.images.length === 0 && run(c, 'tc.effective') === false);
    c = ctx(); c.cardPx = card;
    run(c, 'syncTurnCard(); tc.link.ready = true; tc.link.emit("ready"); tc.link.emit("card", 360, 34, cardPx)');
    c.inTheme = true; run(c, 'syncTurnCard()');
    ok('the map in a cluster theme: the phone\'s own cards, which go with its picture', run(c, 'tc.effective') === false && run(c, 'tc.shown') === false && run(c, 'sceneOpts("map").directions') === true);
    c.inTheme = false; run(c, 'syncTurnCard()');
    ok('... out of it again: the compact card again', run(c, 'tc.effective') === true && run(c, 'tc.shown') === true);
    c = ctx();
    c.player = { opts: { source: 'url', output: 'map' } };
    run(c, 'syncTurnCard()');
    ok('a stream URL on the cluster: no card', run(c, 'tc.effective') === false && c.images.length === 0);
    c = ctx(); c.there = false; run(c, 'syncTurnCard()');
    ok('hook111\'s folder not there yet: the reader waits for it', run(c, 'tc.link.starts') === 0);
    c.there = true; run(c, 'syncTurnCard()');
    ok('... and starts once it is', run(c, 'tc.link.starts') === 1);
    c = ctx();
    run(c, 'syncTurnCard(); tc.link.ready = true; tc.link.emit("ready"); tc.link.emit("state", { guiding: 0, provider: 0, navView: 2 })');
    c.cardPx = card; run(c, 'tc.link.emit("card", 360, 34, cardPx)');
    c.player = null; c.restartTimer = {}; c.lastPlay = { source: 'carplay', output: 'map' };
    run(c, 'syncTurnCard()');
    ok('ffmpeg listening again (the restart gap): the reader kept, the card hidden', run(c, 'tc.link.stops') === 0 &&
        run(c, 'tc.effective') === false && run(c, 'tc.shown') === false);
    c.restartTimer = null; c.lastPlay = { source: 'carplay', output: 'map' };
    run(c, 'syncTurnCard()');
    ok('a Stop: no card; the reader stays for the next start in the route', run(c, 'tc.link.stops') === 0 && run(c, 'tc.effective') === false);
    c.settings.enabled = false; run(c, 'syncTurnCard()');
    ok('Cast off: the reader stopped', run(c, 'tc.link.stops') === 1);
    c = ctx();
    run(c, 'syncTurnCard()');
    ok('the style back to the app\'s own: the reader stopped', run(c, 'setCardStyle("phone")') === null && run(c, 'tc.link.stops') === 1 &&
        run(c, 'setCardStyle("big")') !== null);
}

function reasonsFit() {
    /* the iDrive row: "Directions card: compact - " then the reason, 90 characters in all */
    const c = ctx();
    const reasons = [];
    run(c, 'syncTurnCard()'); reasons.push(run(c, 'cardBlocked(Date.now())'));
    run(c, 'tc.link.proc = false; tc.link.emit("down", "cannot start (ENOENT)", false)'); reasons.push(run(c, 'cardBlocked(Date.now())'));
    run(c, 'tc.link.ready = true; tc.link.emit("state", { guiding: 1, provider: 1, navView: 3 })'); reasons.push(run(c, 'cardBlocked(Date.now())'));
    run(c, 'tc.link.emit("state", { guiding: 1, provider: 1, navView: 0 })'); reasons.push(run(c, 'cardBlocked(Date.now())'));
    c.now += 60000; c.policy = '{}';
    const full = { bus: 1, kombi: 1, box: 255, boxSub: 65535, boxCount: 9999, guide: 255, guideSub: 65535 };
    [{}, { box: null }, { boxSub: 0 }, { boxCount: 0, boxSub: 0 }, { bus: 0 }].forEach((x) => {
        c.st = { guiding: 1, provider: 99999, navView: 3, screens: 16, stage: Object.assign({}, full, x) };
        run(c, 'tc.link.emit("state", st)'); reasons.push(run(c, 'cardBlocked(Date.now())'));
    });
    const prefix = 'Directions card: compact - '.length;
    ok('every reason fits the iDrive row: ' + reasons.map((r) => r + ' (' + (prefix + r.length) + ')').join('; '),
        reasons.every((r) => typeof r === 'string' && prefix + r.length <= 90));
}

(async () => {
    await reader();
    reasonsFit();
    server();
    console.log(failed ? failed + ' FAILED' : 'all turn card tests passed');
    process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + (e && e.stack)); process.exit(1); });
