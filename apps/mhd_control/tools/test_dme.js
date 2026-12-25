// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* src/dme_link.js and src/mhd_dme.js against a simulated engine computer.
 *   node tools/test_dme.js                                      (Node 8 on) */
'use strict';
const assert = require('assert');
const { DmeLink } = require('../src/dme_link.js');
const { MhdDme } = require('../src/mhd_dme.js');
const { FakeCar, sleep, until } = require('./fake_car.js');

const TIMES = { poll: 40, backoff: [40, 80], settle: 10, idle: 60000, note: 60000, engine: 15 };
const open = [];
async function setup(car, opts) {
    const log = { lines: [] };
    ['info', 'warn', 'error'].forEach((l) => { log[l] = (m) => log.lines.push(l + ': ' + m); });
    const link = new DmeLink(car.builders, log, { busyMs: 5 });
    /* a silent DME is found out sooner than on the road */
    const request = link.request.bind(link);
    link.request = (sid, data) => request(sid, data, 60);
    const saved = [];
    const dme = new MhdDme(link, log, Object.assign({ times: TIMES, saveLast: (l) => saved.push(Object.assign({}, l)) }, opts));
    link.open();
    open.push(dme, link);
    await until('the link', () => link.up);
    return { car, link, dme, log, saved };
}
const reads = (car) => car.sent.filter((s) => /^2324/.test(s)).length;

const CASES = {
    'opened: asks once who it is, then reads; changes nothing': async () => {
        const { car, dme } = await setup(new FakeCar({ flap: 2, map: 3 }));
        assert.deepStrictEqual(car.sent, [], 'nothing is sent before the page shows');
        dme.show();
        await until('the values', () => dme.flap.from === 'dme');
        assert.deepStrictEqual([dme.flap.value, dme.map.value], [2, 3]);
        assert.strictEqual(dme.statusText(), 'MHD+ ready');
        await until('more reads', () => reads(car) >= 6);
        assert.deepStrictEqual(car.sent.slice(0, 4), ['2F044D4844', '22F101', '2324B00060E50001', '2324B00060FD0001']);
        assert.strictEqual(car.sent.filter((s) => s === '2F044D4844').length, 1);
        assert.deepStrictEqual(car.commands(), []);
    },
    'hidden: silence; and a change made on the steering wheel shows': async () => {
        const { car, dme } = await setup(new FakeCar());
        dme.show();
        await until('the values', () => dme.map.from === 'dme');
        car.map = 2; car.flap = 1;
        await until('the new values', () => dme.map.value === 2 && dme.flap.value === 1);
        dme.hide();
        await sleep(30);
        const n = car.sent.length;
        await sleep(200);
        assert.strictEqual(car.sent.length, n);
    },
    'the flap: one command, read back, never again': async () => {
        const { car, dme, saved } = await setup(new FakeCar());
        dme.show();
        assert.strictEqual(await dme.set('flap', 1), true);
        assert.strictEqual(car.flap, 1);
        assert.deepStrictEqual(dme.flap, { value: 1, from: 'dme' });
        assert(/read back/.test(dme.statusText()), dme.statusText());
        assert.strictEqual(await dme.set('flap', 2), true);
        assert.strictEqual(await dme.set('flap', 0), true);
        await sleep(200);
        assert.deepStrictEqual(car.commands(), ['2F0201', '2F0202', '2F0200']);
        assert.deepStrictEqual(saved.pop(), { flap: 0, map: null });
    },
    'each map': async () => {
        const { car, dme } = await setup(new FakeCar({ map: 1 }));
        for (const m of [0, 1, 2, 3]) { assert.strictEqual(await dme.set('map', m), true); assert.strictEqual(car.map, m); }
        assert.deepStrictEqual(car.commands(), ['2F0100', '2F0101', '2F0102', '2F0103']);
        for (const bad of [-1, 4, 1.5, NaN, null, '1']) assert.strictEqual(await dme.set('map', bad).catch(() => false), false, 'map ' + bad);
        assert.strictEqual(car.commands().length, 4);
    },
    'max cooling: only with the engine running, off always; forgotten without the engine': async () => {
        const { car, dme } = await setup(new FakeCar({ rpm: 0 }));
        assert.strictEqual(await dme.set('cooling', 1), false);
        assert(/engine running/.test(dme.statusText()));
        car.rpm = null;
        assert.strictEqual(await dme.set('cooling', 1), false);
        assert.deepStrictEqual(car.commands(), []);
        assert.strictEqual(await dme.set('cooling', 0), true);
        car.rpm = 850;
        assert.strictEqual(await dme.set('cooling', 1), true);
        assert.deepStrictEqual(dme.cooling, { value: 1, from: 'set' });
        await sleep(150);
        assert.strictEqual(dme.cooling.value, 1);
        car.rpm = 0; await sleep(40); car.rpm = 850;            // a stop at a light
        await sleep(150);
        assert.strictEqual(dme.cooling.value, 1);
        car.rpm = 0;
        await until('forgotten', () => dme.cooling.value === null);
        const n = car.rpmReads;
        await sleep(80);
        assert.strictEqual(car.rpmReads, n);
        assert.deepStrictEqual(car.commands(), ['2F0300', '2F0301']);
    },
    'refused: said, nothing kept, not sent again': async () => {
        const { car, dme, saved } = await setup(new FakeCar({ refuse: 0x31 }));
        dme.show();
        assert.strictEqual(await dme.set('flap', 1), false);
        assert(/refused it \(code 31\)/.test(dme.statusText()), dme.statusText());
        await sleep(100);
        assert.strictEqual(dme.flap.value, 0);
        car.refuse = 0x22;
        assert.strictEqual(await dme.set('map', 1), false);
        assert(/not now/.test(dme.statusText()));
        assert.deepStrictEqual(car.commands(), ['2F0201', '2F0101']);
        assert.deepStrictEqual(saved, []);
    },
    'no answer: said, not sent again, back when the ignition is': async () => {
        const { car, dme } = await setup(new FakeCar({ awake: false }));
        dme.show();
        await until('silence', () => dme.silent);
        assert(/not answering/.test(dme.statusText()));
        assert.strictEqual(await dme.set('flap', 1), false);
        assert(/ignition/.test(dme.statusText()));
        car.awake = true;
        await until('the values', () => dme.flap.from === 'dme');
        assert.strictEqual(dme.flap.value, 0);
        assert.deepStrictEqual(car.commands(), ['2F0201']);
    },
    'taken but its echo lost: the read-back counts': async () => {
        const { car, dme } = await setup(new FakeCar({ deaf: true }));
        assert.strictEqual(await dme.set('flap', 1), true);
        assert.deepStrictEqual(car.commands(), ['2F0201']);
    },
    'echoed but not done: the read-back counts': async () => {
        const { dme } = await setup(new FakeCar({ ignore: true }));
        assert.strictEqual(await dme.set('flap', 1), false);
        assert.strictEqual(dme.flap.value, 0);
        assert(/another setting/.test(dme.statusText()));
    },
    'service 23 refused: read through F301, defined again after an ignition cycle': async () => {
        const { car, dme } = await setup(new FakeCar({ read23: false, flap: 2, map: 1 }));
        dme.show();
        await until('the values', () => dme.flap.from === 'dme');
        assert.deepStrictEqual([dme.flap.value, dme.map.value], [2, 1]);
        car.ignition(); car.flap = 1;
        await until('the new value', () => dme.flap.value === 1);
        assert.strictEqual(reads(car), 1);
        assert.strictEqual(await dme.set('map', 3), true);
        assert.deepStrictEqual(dme.map, { value: 3, from: 'dme' });
    },
    'other software: never read; shows what was set here': async () => {
        for (const o of [{ rom: 'other' }, { rom: 'refused' }, { read23: false, read2C: false }]) {
            const { car, dme } = await setup(new FakeCar(o), { last: { flap: 2, map: null } });
            dme.show();
            await until('it to be known', () => dme.readable === false);
            await sleep(20);
            assert.deepStrictEqual([dme.flap, dme.map], [{ value: 2, from: 'last' }, { value: null, from: null }]);
            if (o.rom) assert.strictEqual(reads(car), 0);
            const n = car.sent.length;
            await sleep(120);
            assert.strictEqual(car.sent.length, n, 'nothing left to ask');
            assert.strictEqual(await dme.set('flap', 1), true);
            assert.deepStrictEqual(dme.flap, { value: 1, from: 'set' });
            dme.hide(); dme.show();
            assert.strictEqual(dme.flap.from, 'last');
        }
    },
    'not MHD+: says so': async () => {
        const { dme } = await setup(new FakeCar({ mhd: false }));
        dme.show();
        await until('the answer', () => dme.mhd === false);
        assert(/does not say it runs MHD/.test(dme.statusText()));
        assert.strictEqual(await dme.set('flap', 1), false);
        assert(/refused/.test(dme.statusText()));
    },
    'a busy transport: offered again until taken, sent once': async () => {
        const { car, dme } = await setup(new FakeCar({ busy: 3 }));
        assert.strictEqual(await dme.set('flap', 1), true);
        assert.deepStrictEqual(car.commands(), ['2F0201']);
        car.busy = 99;
        assert.strictEqual(await dme.set('flap', 2), false);
        assert(/^Not sent/.test(dme.statusText()));
    },
    "other apps' replies and 'pending' are not the answer": async () => {
        const { car, dme } = await setup(new FakeCar({ pending: true, stray: [[0x40, [0x6F, 0x02, 0x01]], [0x12, [0x62, 0xF4, 0x0C, 1, 2]],
            [0x12, [0x6F, 0x60, 0xFD, 0x03]], [0x12, [0x6F, 0x02, 0x02]], [0x12, [0x7F, 0x22, 0x31]]], refuse: 0x31 }));
        assert.strictEqual(await dme.set('flap', 1), false);
        assert(/code 31/.test(dme.statusText()));
        car.refuse = null;
        assert.strictEqual(await dme.set('flap', 1), true);
    },
    'the typed proxy, without a native one under it': async () => {
        const { car, dme } = await setup(new FakeCar({ raw: false }));
        assert.strictEqual(await dme.set('flap', 1), true);
        assert.strictEqual(car.flap, 1);
    },
    'one thing at a time': async () => {
        const { car, dme } = await setup(new FakeCar());
        const a = dme.set('flap', 1), b = dme.set('map', 2);
        assert.deepStrictEqual([await a, await b], [true, false]);
        assert.deepStrictEqual(car.commands(), ['2F0201']);
    },
    'nobody there: the reads end': async () => {
        const { car, dme } = await setup(new FakeCar(), { times: Object.assign({}, TIMES, { idle: 100 }) });
        dme.show();
        await sleep(250);
        const n = car.sent.length;
        await sleep(150);
        assert.strictEqual(car.sent.length, n);
        await dme.set('flap', 1);
        const m = car.sent.length;
        await until('reads again', () => car.sent.length > m);
    },
    'nothing but its own requests gets out': async () => {
        const { car, link } = await setup(new FakeCar());
        for (const [sid, data] of [[0x2F, [0x60, 0xFD, 0x03, 0x27, 0x10]], [0x2F, [0x02, 0x03]], [0x2F, [0x01, 0x04]], [0x2F, [0x02, 0x01, 0x00]], [0x2E, [0xF1, 0x90]],
            [0x31, [0x01]], [0x11, [0x01]], [0x23, [0x24, 0xB0, 0x00, 0x60, 0xE6, 0x00, 0x01]], [0x3D, []]]) {
            await link.request(sid, data).then(() => assert.fail('sent'), (e) => assert(/not a request of this app/.test(e.message)));
        }
        assert.deepStrictEqual(car.sent, []);
    },
};

(async () => {
    for (const name of Object.keys(CASES)) {
        try { await CASES[name](); } catch (e) { e.message = name + ': ' + e.message; throw e; }
        open.splice(0).forEach((x) => x.stop());
        console.log('ok  ' + name);
    }
    console.log(Object.keys(CASES).length + ' cases pass');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
