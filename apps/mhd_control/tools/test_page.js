// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* Runs the app's source modules against a fake SDK and HMI built from the
 * shipped uiDescription.json, and a simulated engine computer
 * (fake_car.js). The scaffolding follows vizualyse_cluster's.
 *   node tools/test_page.js                                     (Node 8 on) */
'use strict';
const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { FakeCar, sleep, until } = require('./fake_car.js');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mhd-'));
const DATA = path.join(TMP, 'data'), PICTURES = path.join(TMP, 'pictures');
process.env.MHD_CONTROL_DATA = DATA;
process.env.MHD_PICTURE_DIR = PICTURES;

const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'mgu-app.json'), 'utf8'));
const PKG = path.join(ROOT, MANIFEST.tree), UI_DIR = path.join(PKG, 'rhmiData', 'uiDescriptions', 'ID7');
const UI = JSON.parse(fs.readFileSync(path.join(UI_DIR, 'uiDescription.json'), 'utf8'));
const XML = fs.readFileSync(path.join(UI_DIR, 'application.xml'), 'utf8');
const APP_JSON = JSON.parse(fs.readFileSync(path.join(PKG, 'rhmiData', 'application.json'), 'utf8'));
const PROXIES = JSON.parse(fs.readFileSync(path.join(PKG, 'manifest.json'), 'utf8')).proxies;
const STATE = 'ST_OnlineApps_MhdControl', SETTINGS = 'ST_OnlineApps_MhdControlSettings';

/* ---- fake HMI ----------------------------------------------------------- */
const handles = new Set();
class FakeComponent extends EventEmitter {
    constructor(id, desc) {
        super();
        this.id = Number(id); this.desc = desc; this.text = null; this.cells = {};
        this.items = desc.type === 'dropDownMenu' ? desc.rows.map((r) => r.ItemText.value) : [];
        if (desc.type === 'dropDownMenu') this.on('action', (ev) => { this.cells.SelectedItem = ev.row; this.closed = this.items[ev.row]; });
    }
    getId() { return this.id; }
    setValue(...args) {
        const [row, cell, value, type] = args.length === 3 ? [null].concat(args) : args;
        if (type === 'Text') assert(/^[\x20-\x7e]*$/.test(value) && value.length <= 90, 'ASCII, one row: ' + value);
        if (this.desc.type === 'dropDownMenu') {
            if (cell === 'ItemText') { assert(row < this.desc.rows.length && type === 'Text'); this.items[row] = value; } else {
                assert(row === null && cell in this.desc.cells && type === this.desc.cells[cell].type, cell);
                this.cells[cell] = value;
                if (cell === 'SelectedItem') { assert(value < this.desc.rows.length); this.closed = this.items[value]; }
                if (cell === 'HeaderText') assert(value.length <= 18, 'the heading fits its column: ' + value);
            }
        } else if (cell === 'Graphic') {
            assert(type === 'ResourceId' && handles.has(value) && fs.existsSync(value), 'a loaded picture');
            this.graphic = value;
        } else { assert(row === 0 && cell === 'Text' && type === 'Text'); this.text = value; }
        return Promise.resolve();
    }
    updateResources() { return Promise.resolve(); }
}
const byName = {};
Object.keys(UI.containers).forEach((cid) => {
    const cont = UI.containers[cid];
    byName[cont.name] = new FakeComponent(cid, cont);
    Object.keys(cont.components).forEach((id) => { byName[cont.components[id].name] = new FakeComponent(id, cont.components[id]); });
});
const rhmi = new EventEmitter();
const show = (from, to) => setImmediate(() => { byName[from].emit('visible', { visible: false }); if (to) byName[to].emit('visible', { visible: true }); });
rhmi.getByName = (n) => byName[n] || null;
rhmi.mapEntryState = () => Promise.resolve();
rhmi.openEntryState = () => Promise.resolve();
rhmi.openState = (st) => { assert.strictEqual(st, byName[SETTINGS]); show(STATE, SETTINGS); return Promise.resolve(); };
rhmi.flush = () => Promise.resolve();
rhmi.getResourceBundle = () => ({
    createResourceHandles: (files) => { files.forEach((f) => handles.add(f)); return Promise.resolve(); },
    destroyResourceHandles: (files) => { files.forEach((f) => handles.delete(f)); return Promise.resolve(); } });

/* the HMI's speller: the next answer, null = left without OK */
let typed = null, spellers = 0;
const factory = { create: (id) => {
    assert.strictEqual(id, '02076b22-d19b-4aef-9e8c-0d7305d8b88c');
    spellers++;
    let notify = null;
    return Promise.resolve({ token: 't', proxy: { init: () => Promise.resolve(), waitUntilAvailable: () => Promise.resolve(),
        interactionState: { getValue: () => Promise.resolve('READY') },
        notify: { subscribe: (fn) => { notify = fn; return Promise.resolve(1); }, unsubscribe: () => Promise.resolve() },
        start: (a) => {
            assert(a.startParameters.get(4).length <= 22);
            show(SETTINGS, null);
            setTimeout(() => {
                notify(typed === null ? { interactionState: 'ABORTED' } : { interactionState: 'COMPLETED', interactionParameters: new Map([[102, typed], [105, true]]) });
                byName[SETTINGS].emit('visible', { visible: true });
            }, 1700);                                           // longer than HIDE_SETTLE_MS
            return Promise.resolve();
        } } });
} };

/* ---- fake SDK ----------------------------------------------------------- */
const logs = [], logger = {}, status = [];
['error', 'warn', 'info', 'verbose', 'debug'].forEach((l) => { logger[l] = (m) => logs.push(l + ': ' + m); });
let app = null;
class OnlineApp extends EventEmitter {
    constructor() {
        super();
        app = this;
        this._packageJson = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
        this.appDescription = APP_JSON;
        this.rhmiApplication = rhmi;
        this.startReason = 'ENTRY_POINT';
        const d = APP_JSON.application.entryPoints[0];
        this._eps = [{ entryPoint: { setText: () => Promise.resolve(), setIcon: () => Promise.resolve() },
            getDescription: () => d, init: () => Promise.resolve(), setAvailability: () => Promise.resolve() }];
    }
    start() { setImmediate(() => this.emit('initialized')); return Promise.resolve(); }
    getAppId() { return 'mhd_control'; }
    getEntryPoints() { return this._eps; }
    getLastExecutedEntryPointUuid() { return null; }
    getUseCaseFactory() { return Promise.resolve(factory); }
    initialized() { this._initialized = true; this._appStatusService = {}; return Promise.resolve(); }
    registerActive() { status.push('active'); return Promise.resolve(); }
    registerInactive() { status.push('inactive'); return Promise.resolve(); }
    registerHmiVisible() { return Promise.resolve(); }
    unregisterHmiVisible() { return Promise.resolve(); }
    destroyBundles() { return Promise.resolve(); }
}
const car = new FakeCar({ flap: 0, map: 1 });
/* only what manifest.json asks for can be reached on the unit */
const builders = { buildTypedProxy: (iface, instance) => { assert(PROXIES[iface].instances.indexOf(instance) >= 0, iface); return car.builders.buildTypedProxy(iface, instance); } };
const Module = require('module'), load = Module._load;
const FAKES = { 'oap-sdk/src/core/OnlineApp.js': OnlineApp, 'oap-sdk/src/logging/logging': { getSDKLogger: () => logger }, 'oap-sdk/src/someip/someipBuilders': builders };
Module._load = function (req, parent, isMain) { return FAKES[req] || load.call(this, req, parent, isMain); };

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

const text = (n) => byName[n].text, closed = (n) => byName[n].closed;
const { tilesFor, picture } = require('../src/pictures.js');
const shows = (map, cooling, flap) => {
    const g = byName.mhdPicture.graphic;
    return !!g && fs.existsSync(g) && fs.readFileSync(g).equals(picture(tilesFor({ map, cooling, flap })));
};
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, 'mhd_control.json'), 'utf8'));

(async () => {
    checkPackage();
    fs.mkdirSync(PICTURES); fs.writeFileSync(path.join(PICTURES, 'mhd_1_1.png'), 'old');
    require(path.join(ROOT, MANIFEST.modules[0]));
    await until('the settings from the car', () => text('mhdStatus') === 'MHD+ ready');
    byName[STATE].emit('visible', { visible: true });
    assert.deepStrictEqual([closed('mhdFlap'), closed('mhdMap'), closed('mhdCooling')], ['Stock', 'Map 2', 'Off']);
    assert.deepStrictEqual(['mhdFlap', 'mhdMap', 'mhdCooling'].map((n) => byName[n].cells.HeaderText), ['Exhaust flap', 'Engine map', 'Cooling (unknown)']);
    await until('the picture', () => shows(1, null, 0));
    assert.deepStrictEqual(car.commands(), [], 'opening sets nothing');

    /* a pick: one command, though the press arrives twice */
    byName.mhdFlap.emit('action', { row: 1 });
    byName.mhdFlap.emit('action', { row: 1 });
    rhmi.emit('userEvent', { eventType: 'ACTION', sourceId: 30 });
    await until('the busy text', () => text('mhdStatus') === 'Setting the exhaust flap...');
    await until('the flap open', () => /read back/.test(text('mhdStatus')) && shows(1, null, 1));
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
    await until('cooling on', () => shows(1, 1, 1));
    assert.strictEqual(byName.mhdCooling.cells.HeaderText, 'Max cooling');

    /* names */
    byName.mhdSettings.emit('action', {});
    typed = '  Pump 93 \u2013 daily caf\u00e9 driving map ';
    await sleep(30);
    byName.mhdName2.emit('action', {});
    byName.mhdName3.emit('action', {});                         // while the keyboard is up
    await until('the name', () => text('mhdName2') !== 'Map 2');
    assert.strictEqual(text('mhdName2'), 'Map 2 - Pump 93 daily cafe drivi');
    assert.strictEqual(text('mhdSettingsNote'), 'Saved: ' + text('mhdName2'));
    assert.strictEqual(closed('mhdMap'), text('mhdName2'), 'the closed list shows the new name');
    assert.deepStrictEqual(saved(), { names: ['', 'Pump 93 daily cafe drivi', '', ''], last: { flap: 1, map: null } });
    assert.strictEqual(spellers, 1);
    assert(status.indexOf('inactive') < 0, 'the keyboard is not leaving the app');
    typed = null;
    await sleep(420);
    byName.mhdName2.emit('action', {});
    await sleep(1800);
    assert.strictEqual(saved().names[1], 'Pump 93 daily cafe drivi', 'left without OK');
    typed = '';
    byName.mhdName2.emit('action', {});
    await until('no name', () => text('mhdName2') === 'Map 2');
    typed = 'E40';
    byName.mhdName4.emit('action', {});
    await until('E40', () => byName.mhdMap.items[3] === 'Map 4 - E40');
    const { Settings } = require('../src/settings.js');
    assert.strictEqual(new Settings(logger).label(3), 'Map 4 - E40', 'kept for the next start');
    byName.mhdNamesReset.emit('action', {});
    await until('cleared', () => byName.mhdMap.items[3] === 'Map 4');

    /* the HMI asks for everything again */
    byName.mhdStatus.text = null; byName.mhdMap.items = [];
    const before = byName.mhdPicture.graphic;
    rhmi.emit('restoreHmi');
    await until('all again', () => text('mhdStatus') && byName.mhdMap.items.length === 4 && byName.mhdPicture.graphic !== before);
    await until('one picture kept', () => fs.readdirSync(PICTURES).length === 1);
    assert.strictEqual(handles.size, 1);

    /* left: silence; and nothing undone at the end */
    show(SETTINGS, null);
    await until('hidden', () => status[status.length - 1] === 'inactive');
    await sleep(100);
    const n = car.sent.length;
    await sleep(5500);
    assert.strictEqual(car.sent.length, n, 'nothing is sent from the background');
    assert.deepStrictEqual(car.commands(), ['2F0201', '2F0103', '2F0301']);
    const exit = process.exit;
    let ended = null;
    process.exit = (c) => { ended = c; };
    app.emit('shutdown', 'test');
    await until('the end', () => ended === 0);
    process.exit = exit;
    assert.strictEqual(car.sent.length, n);
    assert.deepStrictEqual([car.flap, car.cooling], [1, 1]);
    assert.strictEqual(fs.readdirSync(PICTURES).length, 0);
    const bad = logs.filter((l) => /^error|render failed|picture|TypeError/.test(l));
    assert.deepStrictEqual(bad, []);
    ['mhd_control.json'].forEach((f) => fs.unlinkSync(path.join(DATA, f)));
    [DATA, PICTURES, TMP].forEach((d) => fs.rmdirSync(d));
    console.log('page: all checks pass');
    process.exit(0);
})().catch((e) => { console.error(e); console.error(logs.join('\n')); process.exit(1); });
