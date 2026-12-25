// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* The package agrees with itself, and the app without the renderer: its
 * plain list, against a fake head unit (fake_hmi.js) and car (fake_car.js).
 *   node tools/test_page.js                                     (Node 8 on) */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
process.env.MGU_RENDERD_SOCKET = '/nonexistent/render.sock';
const { ROOT, PKG, UI, XML, APP_JSON, DATA, STATE, SETTINGS, byName, hmi, car, logs, logger, status, start, text, closed, saved, end, clean } = require('./fake_hmi.js');
const { sleep, until } = require('./fake_car.js');
const { rhmi } = hmi;

function checkPackage() {
    Object.keys(UI.containers).forEach((cid) => {
        const block = XML.split('<container id="' + cid + '"')[1].split('</container>')[0];
        const inXml = (block.match(/<component id="\d+" type="\w+"/g) || []).map((s) => s.replace(/<component id="(\d+)" type="(\w+)"/, '$1 $2'));
        assert.deepStrictEqual(inXml.sort(), Object.keys(UI.containers[cid].components).map((id) => id + ' ' + UI.containers[cid].components[id].type).sort());
    });
    const ids = XML.match(/ id="\d+" (type|name)/g);
    assert.strictEqual(new Set(ids.map((s) => s.match(/\d+/)[0])).size, ids.length, 'ids share one space');
    /* our own uuids */
    const uuids = (a) => [a.uuid, a.stringBundleUuid, a.resourceBundleUuid].concat(a.entryPoints.map((e) => e.uuid));
    const mine = uuids(APP_JSON.application), apps = path.join(ROOT, '..');
    assert.strictEqual(new Set(mine).size, 4);
    fs.readdirSync(apps).filter((n) => n !== 'mhd_control').forEach((n) => fs.readdirSync(path.join(apps, n)).filter((d) => /@[\d.]+$/.test(d)).forEach((d) => {
        const f = path.join(apps, n, d, 'rhmiData', 'application.json');
        if (fs.existsSync(f)) uuids(JSON.parse(fs.readFileSync(f, 'utf8')).application).forEach((u) => assert(mine.indexOf(u) < 0, 'uuid of ' + n));
    }));
    const texts = JSON.parse(fs.readFileSync(path.join(PKG, 'rhmiData', 'variantGroups', 'Common', 'texts', 'en_GB.json'), 'utf8'));
    (JSON.stringify([UI, APP_JSON]).match(/SID_\w+/g)).forEach((sid) => assert(texts[sid], sid));
    assert(fs.existsSync(path.join(PKG, 'rhmiData', 'variantGroups', 'Common', 'images', APP_JSON.application.entryPoints[0].icon)));
}

(async () => {
    checkPackage();
    start();
    await until('the settings from the car', () => text('mhdStatus') === 'MHD+ ready');
    assert.strictEqual(hmi.at, STATE);
    assert.deepStrictEqual([closed('mhdFlap'), closed('mhdMap'), closed('mhdCooling')], ['Stock', 'Map 2', 'Off']);
    assert.deepStrictEqual(['mhdFlap', 'mhdMap', 'mhdCooling'].map((n) => byName[n].cells.HeaderText), ['Exhaust flap', 'Engine map', 'Cooling (unknown)']);
    assert.deepStrictEqual(car.commands(), [], 'opening sets nothing');

    /* a pick: one command, though the press arrives twice */
    byName.mhdFlap.emit('action', { row: 1 });
    byName.mhdFlap.emit('action', { row: 1 });
    rhmi.emit('userEvent', { eventType: 'ACTION', sourceId: 30 });
    await until('the busy text', () => text('mhdStatus') === 'Setting the exhaust flap...');
    await until('the flap open', () => /read back/.test(text('mhdStatus')));
    assert.strictEqual(byName.mhdFlap.cells.SelectedItem, 1);
    assert.deepStrictEqual(car.commands(), ['2F0201']);

    /* refused: the list goes back to what the car has */
    car.refuse = 0x31;
    byName.mhdMap.emit('action', { row: 3 });
    await until('the refusal', () => /refused/.test(text('mhdStatus')));
    await until('the choice back', () => byName.mhdMap.cells.SelectedItem === 1);
    car.refuse = null;
    /* an action without a row chooses nothing */
    await sleep(420);
    byName.mhdMap.emit('action', {});
    await sleep(20);
    assert.strictEqual(byName.mhdMap.cells.SelectedItem, 1);
    assert.strictEqual(car.commands().length, 2);

    car.rpm = 0;
    byName.mhdCooling.emit('action', { row: 1 });
    await until('the engine message', () => /engine running/.test(text('mhdStatus')));
    await until('off again', () => byName.mhdCooling.cells.SelectedItem === 0);
    car.rpm = 800;
    await sleep(420);
    byName.mhdCooling.emit('action', { row: 1 });
    await until('cooling on', () => /^Max cooling is on/.test(text('mhdStatus')));
    assert.strictEqual(byName.mhdCooling.cells.HeaderText, 'Max cooling');

    /* names */
    byName.mhdSettings.emit('action', {});
    hmi.typed = '  Pump 93 \u2013 daily caf\u00e9 driving map ';
    await sleep(30);
    byName.mhdName2.emit('action', {});
    byName.mhdName3.emit('action', {});                         // while the keyboard is up
    await until('the name', () => text('mhdName2') !== 'Map 2');
    assert.strictEqual(text('mhdName2'), 'Map 2: Pump 93 daily cafe drivi');
    assert.strictEqual(text('mhdSettingsNote'), 'Saved: map 2 is now Pump 93 daily cafe drivi.');
    assert.strictEqual(closed('mhdMap'), 'Pump 93 daily cafe drivi', 'the closed list shows the new name');
    assert.deepStrictEqual(saved(), { names: ['', 'Pump 93 daily cafe drivi', '', ''], last: { flap: 1, map: null } });
    assert.strictEqual(hmi.spellers, 1);
    assert(status.indexOf('inactive') < 0, 'the keyboard is not leaving the app');
    hmi.typed = null;
    await sleep(420);
    byName.mhdName2.emit('action', {});
    await sleep(1800);
    assert.strictEqual(saved().names[1], 'Pump 93 daily cafe drivi', 'left without OK');
    hmi.typed = '';
    byName.mhdName2.emit('action', {});
    await until('no name', () => text('mhdName2') === 'Map 2');
    hmi.typed = 'E40';
    byName.mhdName4.emit('action', {});
    await until('E40', () => byName.mhdMap.items[3] === 'E40');
    const { Settings } = require('../src/settings.js');
    assert.strictEqual(new Settings(logger).label(3), 'E40', 'kept for the next start');
    byName.mhdNamesReset.emit('action', {});
    await until('cleared', () => byName.mhdMap.items[3] === 'Map 4');

    /* the HMI asks for everything again */
    byName.mhdStatus.text = null; byName.mhdMap.items = [];
    rhmi.emit('restoreHmi');
    await until('all again', () => text('mhdStatus') && byName.mhdMap.items.length === 4);

    /* left: silence; and nothing undone at the end */
    assert.strictEqual(hmi.at, SETTINGS);
    hmi.show(null);
    await until('hidden', () => status[status.length - 1] === 'inactive');
    await sleep(100);
    const n = car.sent.length;
    await sleep(5500);
    assert.strictEqual(car.sent.length, n, 'nothing is sent from the background');
    assert.deepStrictEqual(car.commands(), ['2F0201', '2F0103', '2F0301']);
    await end();
    assert.strictEqual(car.sent.length, n);
    assert.deepStrictEqual([car.flap, car.cooling], [1, 1]);
    const bad = logs.filter((l) => /^error|render failed|TypeError/.test(l));
    assert.deepStrictEqual(bad, []);
    clean();
    console.log('page: all checks pass');
    process.exit(0);
})().catch((e) => { console.error(e); console.error(logs.join('\n')); process.exit(1); });
