// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* A head unit for the tests: a fake SDK and HMI built from the shipped
 * uiDescription.json, around the simulated car (fake_car.js). The
 * scaffolding follows vizualyse_cluster's. */
'use strict';
const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { FakeCar } = require('./fake_car.js');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mhd-'));
const DATA = path.join(TMP, 'data');
process.env.MHD_CONTROL_DATA = DATA;

const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'mgu-app.json'), 'utf8'));
const PKG = path.join(ROOT, MANIFEST.tree), UI_DIR = path.join(PKG, 'rhmiData', 'uiDescriptions', 'ID7');
const UI = JSON.parse(fs.readFileSync(path.join(UI_DIR, 'uiDescription.json'), 'utf8'));
const XML = fs.readFileSync(path.join(UI_DIR, 'application.xml'), 'utf8');
const APP_JSON = JSON.parse(fs.readFileSync(path.join(PKG, 'rhmiData', 'application.json'), 'utf8'));
const PROXIES = JSON.parse(fs.readFileSync(path.join(PKG, 'manifest.json'), 'utf8')).proxies;
const STATE = 'ST_OnlineApps_MhdControl', SETTINGS = STATE + 'Settings', EMBED = STATE + 'Embed', LAYER = STATE + 'Layer';

/* ---- fake HMI ----------------------------------------------------------- */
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
        } else { assert(row === 0 && cell === 'Text' && type === 'Text'); this.text = value; }
        return Promise.resolve();
    }
    setVisible(v) { this.shown = v; return Promise.resolve(); }
    updateResources() { return Promise.resolve(); }
}
const byName = {};
Object.keys(UI.containers).forEach((cid) => {
    const cont = UI.containers[cid];
    byName[cont.name] = new FakeComponent(cid, cont);
    Object.keys(cont.components).forEach((id) => { byName[cont.components[id].name] = new FakeComponent(id, cont.components[id]); });
});
const rhmi = new EventEmitter();
/* the state on the screen; another one opened takes its place */
const hmi = { rhmi: rhmi, at: null, entry: null, typed: null, spellers: 0 };
hmi.show = (name) => {
    const from = hmi.at;
    hmi.at = name;
    if (from === name) return;
    setImmediate(() => {
        if (from) byName[from].emit('visible', { visible: false });
        if (name) { byName[name].emit('visible', { visible: true }); byName[name].emit('focus', { focus: true }); }
    });
};
const nameOf = (st) => Object.keys(byName).find((n) => byName[n] === st);
rhmi.getByName = (n) => byName[n] || null;
rhmi.mapEntryState = (uuid, st) => { hmi.entry = nameOf(st); return Promise.resolve(); };
rhmi.openEntryState = () => { hmi.show(hmi.entry); return Promise.resolve(); };
rhmi.openState = (st) => { hmi.show(nameOf(st)); return Promise.resolve(); };
rhmi.flush = () => Promise.resolve();

/* the HMI's speller: the next answer, null = left without OK */
const factory = { create: (id) => {
    assert.strictEqual(id, '02076b22-d19b-4aef-9e8c-0d7305d8b88c');
    hmi.spellers++;
    let notify = null;
    return Promise.resolve({ token: 't', proxy: { init: () => Promise.resolve(), waitUntilAvailable: () => Promise.resolve(),
        interactionState: { getValue: () => Promise.resolve('READY') },
        notify: { subscribe: (fn) => { notify = fn; return Promise.resolve(1); }, unsubscribe: () => Promise.resolve() },
        start: (a) => {
            assert(a.startParameters.get(4).length <= 22);
            const from = hmi.at;
            hmi.show(null);
            setTimeout(() => {
                notify(hmi.typed === null ? { interactionState: 'ABORTED' } : { interactionState: 'COMPLETED', interactionParameters: new Map([[102, hmi.typed], [105, true]]) });
                hmi.show(from);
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
    getLastExecutedEntryPointUuid() { return APP_JSON.application.entryPoints[0].uuid; }
    getUseCaseFactory() { return Promise.resolve(factory); }
    initialized() { this._initialized = true; this._appStatusService = {}; return Promise.resolve(); }
    registerActive() { status.push('active'); return Promise.resolve(); }
    registerInactive() { status.push('inactive'); return Promise.resolve(); }
    registerHmiVisible() { return Promise.resolve(); }
    unregisterHmiVisible() { return Promise.resolve(); }
    destroyBundles() { return Promise.resolve(); }
}
const car = new FakeCar({ flap: 0, map: 1 });
/* FrontCCU: the controller as every app can read it */
let dial = () => { throw new Error('nobody reads the controller'); };
const frontCcu = { init: () => Promise.resolve(), waitUntilAvailable: () => Promise.resolve(),
    statusRotaryEncoderState: { subscribe: (fn) => { dial = fn; return Promise.resolve(1); } } };
/* only what manifest.json asks for can be reached on the unit */
const builders = { buildTypedProxy: (iface, instance) => { assert(PROXIES[iface].instances.indexOf(instance) >= 0, iface); return /FrontCCU$/.test(iface) ? Promise.resolve(frontCcu) : car.builders.buildTypedProxy(iface, instance); } };
const Module = require('module'), load = Module._load;
const FAKES = { 'oap-sdk/src/core/OnlineApp.js': OnlineApp, 'oap-sdk/src/logging/logging': { getSDKLogger: () => logger }, 'oap-sdk/src/someip/someipBuilders': builders };
Module._load = function (req, parent, isMain) { return FAKES[req] || load.call(this, req, parent, isMain); };

const start = () => { require(path.join(ROOT, MANIFEST.modules[0])); return app; };
module.exports = { ROOT, PKG, UI, XML, APP_JSON, DATA, STATE, SETTINGS, EMBED, LAYER, byName, hmi, car, logs, logger, status, start, dial: (s) => dial(s),
    text: (n) => byName[n].text, closed: (n) => byName[n].closed,
    saved: () => JSON.parse(fs.readFileSync(path.join(DATA, 'mhd_control.json'), 'utf8')),
    /* the manager ends the app: resolves once it has left */
    end: () => new Promise((resolve) => { const exit = process.exit; process.exit = () => { process.exit = exit; resolve(); }; app.emit('shutdown', 'test'); }),
    clean: () => { fs.readdirSync(DATA).forEach((f) => fs.unlinkSync(path.join(DATA, f))); fs.rmdirSync(DATA); fs.rmdirSync(TMP); } };
