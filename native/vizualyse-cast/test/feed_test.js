// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* src/feed.js with the performance mode's own ffmpeg arguments: each picture
 * comes out when it goes in, on an uneven clock, not with the next one; every
 * picture, byte for byte what ffmpeg makes of the plain stream; a picture in
 * parts is noticed and the connection closed; the port taken over from the
 * run before.   FFMPEG=<ffmpeg> node test/feed_test.js   (about 15 s) */
'use strict';
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { PassThrough } = require('stream');
const { Feed, begins, AUD } = require('../src/feed.js');
const cp = require('../src/carplay_screen.js');
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
let failed = 0;
function ok(name, cond) { console.log((cond ? 'ok   ' : 'FAIL ') + name); if (!cond) failed++; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function connect(port) {
    return new Promise((resolve) => {
        const go = () => { const s = net.connect(port, '127.0.0.1'); s.on('connect', () => { s.setNoDelay(true); resolve(s); }); s.on('error', () => setTimeout(go, 30)); };
        go();
    });
}
/* a stream as hook111 sends it: no delimiters, no SEI; its pictures */
function pictures() {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cast-feed-')), 'a.h264');
    execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=984x480:r=16:d=8', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast',
        '-tune', 'zerolatency', '-bf', '0', '-x264-params', 'keyint=9999:aud=0:sliced-threads=0:threads=1:slices=1', '-bsf:v', 'filter_units=remove_types=6', '-f', 'h264', f]);
    const b = fs.readFileSync(f), at = [];
    /* hook111 writes four-byte start codes */
    for (let i = 0; i + 3 < b.length; i++) if (!b[i] && !b[i + 1] && b[i + 2] === 1) at.push(i);
    const out = []; let cur = [];
    at.forEach((x, k) => {
        let e = k + 1 < at.length ? at[k + 1] : b.length;
        if (k + 1 < at.length && b[e - 1] === 0) e--;
        cur.push(Buffer.from([0]), b.slice(x, e));
        const t = b[x + 3] & 31;
        if (t === 1 || t === 5) { out.push(Buffer.concat(cur)); cur = []; }
    });
    return out;
}
async function timing(au) {
    const fr = cp.frameFor('map', { perf: true }), size = fr.w * fr.h * 3 / 2, port = 46301;
    const ff = spawn(FFMPEG, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '3'].concat(cp.perfInputArgs(), cp.perfOutputArgs('map', fr)), { stdio: ['pipe', 'pipe', 'pipe'] });
    const exit = new Promise((r) => ff.on('exit', r));
    let have = 0, err = '', cuts = 0; const out = [], sent = [], parts = [];
    ff.stdout.on('data', (d) => { parts.push(d); have += d.length; while (have >= size) { have -= size; out.push(Date.now()); } });
    ff.stderr.on('data', (d) => { err += d; });
    const feed = new Feed(port, ff.stdin, 4);
    feed.on('cut', () => cuts++);
    const s = await connect(port);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const a of au) { sent.push(Date.now()); s.write(a); await sleep(45 + rnd() * 35 + (rnd() < 0.08 ? 70 : 0)); }
    await sleep(300);
    const before = out.length;
    const late = sent.map((t, i) => (out[i] || Infinity) - t).slice(8).sort((a, b) => a - b);
    const med = late[late.length >> 1], p95 = late[Math.floor(late.length * 0.95)];
    ok('every picture out while the stream still runs, the last one too (' + before + ' of ' + au.length + ')', before === au.length);
    ok('each out as it came: ' + med + ' ms after (median), ' + p95 + ' ms (95 %); under half a picture\'s time', med < 30 && p95 < 45);
    s.end();
    const code = await exit;
    /* the last mark has no picture after it: ffmpeg says so, once, as it ends */
    const other = err.split('\n').filter((l) => l.trim() && !/missing picture in access unit with size 6|no frame!|Error submitting packet to decoder/.test(l));
    ok('the connection over: ffmpeg ends by itself, nothing cut, no complaint but the last mark\'s', code === 0 && !other.length && err.split('missing picture').length <= 2 && cuts === 0 && feed.closed);
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cast-feed-')), 'b.h264');
    fs.writeFileSync(f, Buffer.concat(au));
    const ref = execFileSync(FFMPEG, ['-v', 'error', '-f', 'h264', '-i', f].concat(cp.perfOutputArgs('map', fr)), { maxBuffer: 1 << 30 });
    ok('byte for byte the pictures of the plain stream', Buffer.concat(parts).equals(ref));
}
async function edges(au) {
    ok('begins: a parameter set, a picture\'s first slice; not a later slice, not the middle of one',
        begins(Buffer.from([0, 0, 0, 1, 0x67, 0x64])) && begins(au[1]) && !begins(Buffer.from([0, 0, 0, 1, 0x41, 0x40])) && !begins(au[1].slice(40)));
    const out = new PassThrough(), got = []; out.on('data', (d) => got.push(d));
    const feed = new Feed(46302, out, 4); let cuts = 0; feed.on('cut', () => cuts++);
    const s = await connect(46302); let closed = false; s.on('close', () => { closed = true; }); s.on('error', () => {});
    const a = au[1], half = a.length >> 1;
    s.write(a.slice(0, half)); await sleep(60); s.write(a.slice(half)); await sleep(60);
    ok('a picture in parts: noticed, the connection closed, the rest not passed on', cuts === 1 && closed && Buffer.concat(got).equals(Buffer.concat([a.slice(0, half), AUD])));
    const out0 = new PassThrough(), got0 = []; out0.on('data', (d) => got0.push(d));
    const f0 = new Feed(46303, out0, 0), s0 = await connect(46303);
    s0.write(a.slice(0, half)); await sleep(60); s0.write(a.slice(half)); await sleep(60);
    ok('ends not marked (0): the bytes as they are', Buffer.concat(got0).equals(a)); f0.close();
    /* ffmpeg slow to read: nothing lost, no mark inside a picture */
    const slow = new PassThrough({ highWaterMark: 1024 }); const g2 = [];
    const f2 = new Feed(46304, slow, 4); let cut2 = 0; f2.on('cut', () => cut2++);
    const s2 = await connect(46304), big = Buffer.concat([au[0].slice(0, 6), Buffer.alloc(300000, 0x55)]);
    s2.write(big); await sleep(80);
    slow.on('data', (d) => { g2.push(d); slow.pause(); setTimeout(() => slow.resume(), 1); });
    await sleep(900);
    ok('a reader that falls behind: the picture whole, then its mark', cut2 === 0 && Buffer.concat(g2).equals(Buffer.concat([big, AUD]))); f2.close();
    /* the port still held by the run before */
    const held = net.createServer(() => {}); await new Promise((r) => held.listen(46305, '127.0.0.1', r));
    const out3 = new PassThrough(); out3.resume(); const f3 = new Feed(46305, out3, 4);
    await sleep(100); held.close(); await sleep(400);
    const s3 = await connect(46305); await sleep(50);
    ok('the port still held: taken once it is free', !!f3.sock); s3.destroy(); f3.close();
}
(async () => {
    const au = pictures();
    await Promise.all([timing(au), edges(au)]);
    console.log(failed ? failed + ' FAILED' : 'all feed tests passed');
    process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + (e && e.stack)); process.exit(1); });
