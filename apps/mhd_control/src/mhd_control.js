// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/**
 * mhd_control - MHD Control: the exhaust flap, the engine map and max
 * cooling of an MHD+ tuned engine computer.
 *
 * The page is drawn (ui.js) by mgu-render, the Store's renderer (screen.js):
 * sections on the left, the chosen one's picture and state in the middle,
 * its choices on the right, by touch or the controller. It has two HMI
 * states: Embed (the renderer draws inside it) and Layer (over it), each
 * with invisible buttons the HMI can move its focus over. Without the
 * renderer the app shows a plain list of BMW's own rows instead.
 *
 * What is chosen goes to the engine computer once (mhd_dme.js), which keeps
 * it: the app has nothing to repeat and need not run. The page shows what
 * the engine computer reports, not what was pressed. It is asked only while
 * the page shows.
 *
 * The structure (lifecycle, entry point, presses, texts) follows this
 * repository's vizualyse_cluster by Yousaf Khan, after Robert Nisipeanu's
 * apps.
 */
'use strict';

const OnlineApp = require('oap-sdk/src/core/OnlineApp.js');
const logging = require('oap-sdk/src/logging/logging');
const { DmeLink } = require('./dme_link.js');
const { MhdDme } = require('./mhd_dme.js');
const { Settings, NAME_CHARS } = require('./settings.js');
const { spell } = require('./speller.js');
const { Screen } = require('./screen.js');

const logger = logging.getSDKLogger();

const STATE_NAME = 'ST_OnlineApps_MhdControl';
const SETTINGS_NAME = 'ST_OnlineApps_MhdControlSettings';
/* the drawn page's states, and the buttons under it */
const HOSTS = { embed: 'ST_OnlineApps_MhdControlEmbed', layer: 'ST_OnlineApps_MhdControlLayer' };
const PROXIES = 9;
const proxyName = (mode, i) => 'mhd' + (mode === 'embed' ? 'Embed' : 'Layer') + i;
const N = { status: 'mhdStatus', flap: 'mhdFlap', map: 'mhdMap', cooling: 'mhdCooling', settings: 'mhdSettings',
    note: 'mhdSettingsNote', name1: 'mhdName1', name2: 'mhdName2', name3: 'mhdName3', name4: 'mhdName4', reset: 'mhdNamesReset' };
const NAMES = [N.name1, N.name2, N.name3, N.name4];
/* the drop-down's heading, long and, before "(...)", short: its column holds about 18 characters */
const HEADS = { flap: ['Exhaust flap', 'Flap'], map: ['Engine map', 'Map'], cooling: ['Max cooling', 'Cooling'] };
const KINDS = Object.keys(HEADS);
const NOTE = 'Press a map to give it a name (up to ' + NAME_CHARS + ' characters).';
const PRESS_DEDUPE_MS = 400;
const HIDE_SETTLE_MS = 1500;            // a state gone this long with no other of ours: the page was left
const ROW_CHARS = 90;
const RENDERER_WAIT_MS = 1500;          // at start: how long the renderer may take to answer before the list shows
const CONTROLLER = 'de.bmw.infotainment.controlelements.FrontCCU';

function oneRow(line) {
    const flat = String(line || '').replace(/\s+/g, ' ');
    return flat.length > ROW_CHARS ? flat.slice(0, ROW_CHARS - 3) + '...' : flat;
}

/* RHMI event values arrive as booleans, or as 1/0 on some HMIs. */
function isTrue(raw) {
    return raw === true || raw === 'true' || raw === 1 || raw === '1';
}

class MhdControlApp extends OnlineApp {
    constructor() {
        super();
        this._state = null;
        this._settingsState = null;
        this._components = {};
        this._actionById = {};
        this._focusById = {};
        this._lastPress = {};
        this._written = {};
        this._visible = false;
        this._sawForeground = false;
        this._statesShown = {};
        this._hideTimer = null;
        this._spelling = false;
        this._ui = 'list';                  // 'list', 'embed' or 'layer': what shows
        this._screen = null;
        this._entryUuid = null;
        this._proxyShown = {};
        this._shutdownPromise = null;
        this._settings = new Settings(logger);
        this._link = null;
        this._dme = null;
        this._note = NOTE;

        this.on('initialized', () => {
            Promise.resolve().then(() => this._appInitialized())
                .catch((err) => logger.error('mhd_control init failed: ' + (err && err.message)));
        });
        this.on('shutdown', (reason) => this._handleShutdown(reason));
        this.on('error', (err) => logger.warn('OnlineApp error: ' + (err && err.message)));
        this.on('entryPointExecute', (uuid) => this._onEntryPointExecute(uuid));
        this.on('changeVisibility', (data) => {
            if (data && data.visible === false) this._setVisible(false);
        });
    }

    _appInitialized() {
        logger.info('mhd_control ' + this.getAppId() + ' v' + this._packageJson.version + ' starting');
        if (!this.rhmiApplication) {
            logger.info('no RhmiApplication for this start reason; initializing without a screen');
            return this.initialized();
        }
        const foregroundStart = this._startedForeground();
        this._link = new DmeLink(require('oap-sdk/src/someip/someipBuilders'), logger);
        this._dme = new MhdDme(this._link, logger, { last: this._settings.last, saveLast: (last) => this._settings.saveLast(last) });
        if (this._settings.last.flap !== null) this._settings.share(this._settings.last.flap);
        this._dme.on('change', () => { const f = this._dme.flap; if (f && (f.from === 'dme' || f.from === 'set')) this._settings.share(f.value); });
        this._dme.on('change', () => this._render());
        this._screen = new Screen({ log: logger, proxies: PROXIES, model: () => this._model(), act: (act) => this._act(act),
            proxy: (mode, i, label) => this._writeProxy(mode, i, label) });
        this._screen.on('mode', (mode) => this._useUi(mode || 'list'));
        return Promise.resolve()
            .then(() => this._setupRhmi())
            .then(() => this._rendererAnswer())
            .then(() => this._registerEntryPoints())
            .then(() => {
                if (foregroundStart) this.registerActive();
                return this.initialized();
            })
            .then(() => {
                this._link.open();
                this._watchController();
                if (foregroundStart) {
                    this._sawForeground = true;
                    this._setVisible(true);
                }
                const lastUuid = this.getLastExecutedEntryPointUuid && this.getLastExecutedEntryPointUuid();
                return lastUuid ? this._onEntryPointExecute(lastUuid) : undefined;
            });
    }

    _startedForeground() {
        const FOREGROUND_REASONS = ['ENTRY_POINT', 'LUM', 'BOOKMARK', 'START_WIDGET', 'TRIGGER_HMI', 'SPEECH_COMMAND'];
        const data = this.getVisibilityData && this.getVisibilityData();
        const reason = (data && data.reason) || this.startReason;
        return FOREGROUND_REASONS.indexOf(reason) >= 0;
    }

    /* ---- RHMI ---- */
    _setupRhmi() {
        const rhmi = this.rhmiApplication;
        this._state = rhmi.getByName(STATE_NAME);
        this._settingsState = rhmi.getByName(SETTINGS_NAME);
        if (!this._state || !this._settingsState) return Promise.reject(new Error('uiDescription lacks a state'));
        const names = Object.keys(N).map((k) => N[k]);
        names.forEach((name) => { this._components[name] = rhmi.getByName(name); });
        const missing = names.filter((name) => !this._components[name]);
        if (missing.length) return Promise.reject(new Error('uiDescription lacks ' + missing.join(', ')));
        this._states = { list: this._state };
        Object.keys(HOSTS).forEach((mode) => {
            const state = this._states[mode] = rhmi.getByName(HOSTS[mode]);
            if (!state) throw new Error('uiDescription lacks ' + HOSTS[mode]);
            state.on('visible', (ev) => {
                const visible = isTrue(ev && ev.visible);
                if (mode === this._ui) this._screen.setShown(visible);
                this._onStateVisible(mode, visible);
            });
            state.on('focus', (ev) => { if (mode === this._ui) this._screen.setFocused(isTrue(ev && ev.focus)); });
            for (let i = 0; i < PROXIES; i++) {
                const name = proxyName(mode, i), comp = this._components[name] = rhmi.getByName(name);
                if (!comp) throw new Error('uiDescription lacks ' + name);
                this._bind(name, () => { if (mode === this._ui) this._screen.proxyPress(i); });
                const onFocus = (value) => { if (mode === this._ui) this._screen.proxyFocus(i, isTrue(value)); };
                try { this._focusById[Number(comp.getId())] = onFocus; } catch (e) { /* its own event only */ }
                comp.on('focus', (ev) => onFocus(ev && ev.value));
            }
        });

        /* a drop-down's choice comes only with its own action (ev.row); the HMI
         * has moved the shown choice already, the render puts the true one back */
        KINDS.forEach((kind) => this._components[N[kind]].on('action', (ev) => this._press(N[kind], () => {
            delete this._written['selected:' + N[kind]];
            const row = ev && Number(ev.row);
            if (ev && ev.row !== undefined && ev.row !== null && Number.isInteger(row)) this._choose(kind, row);
            else this._render();
        })));
        this._bind(N.settings, () => this._openSettings());
        NAMES.forEach((name, map) => this._bind(name, () => this._rename(map)));
        this._bind(N.reset, () => this._clearNames());
        rhmi.on('userEvent', (ev) => {
            const entry = ev && ev.eventType === 'ACTION' && this._actionById[Number(ev.sourceId)];
            if (entry) this._press(entry.name, entry.handler);
            const focus = ev && ev.eventType === 'FOCUS' && this._focusById[Number(ev.sourceId)];
            if (focus) focus((ev.parameterMap || {})[0]);
        });
        rhmi.on('applicationStackChanged', (stack) => {
            const keys = stack && typeof stack === 'object' ? Object.keys(stack) : [];
            if (!keys.length) return;
            if (Object.prototype.hasOwnProperty.call(stack, 'ROOT_APP')) {
                this._sawForeground = true;
                this._setVisible(true);
            } else if (this._sawForeground) {
                this._setVisible(false);
            }
        });
        rhmi.on('restoreHmi', () => {
            logger.info('RESTORE_HMI: re-pushing page content');
            this._written = {};
            this._proxyShown = {};
            this._render();
        });
        [this._state, this._settingsState].forEach((state, i) => state.on('visible', (event) => this._onStateVisible(i ? 'settings' : 'list', isTrue(event && event.visible))));
        return [this._state, this._settingsState, this._states.embed, this._states.layer]
            .reduce((p, state) => p.then(() => state.updateResources()), Promise.resolve())
            .then(() => {
                logger.info('page ready: ' + names.length + ' components found');
                this._render();
            });
    }

    _bind(name, handler) {
        const comp = this._components[name];
        let id = null;
        try { id = comp.getId(); } catch (e) { id = null; }
        if (id !== null) this._actionById[Number(id)] = { name: name, handler: handler };
        comp.on('action', () => this._press(name, handler));
    }

    _press(name, handler) {
        const now = Date.now();
        if (now - (this._lastPress[name] || 0) < PRESS_DEDUPE_MS) return;
        this._lastPress[name] = now;
        logger.info('BUTTON ACTION ' + name);
        try { handler(); } catch (err) { logger.warn(name + ' failed: ' + (err && err.message)); }
    }

    /* The app manager inserts the tile from application.json and hands it to
     * the app at start; the SDK emits 'entryPointExecute' on a tap. */
    _registerEntryPoints() {
        const descriptions = (this.appDescription && this.appDescription.application.entryPoints) || [];
        const ours = this.getEntryPoints().find((ep) => descriptions.some((d) => d.uuid === ep.getDescription().uuid));
        if (!ours) return Promise.reject(new Error('no entry point handed over by the manager'));
        const description = ours.getDescription();
        return ours.init()
            .then(() => {
                this._entryUuid = description.uuid;
                return this.rhmiApplication.mapEntryState(description.uuid, this._states[this._ui]);
            })
            .then(() => Promise.resolve()
                .then(() => ours.entryPoint.setText(description.textId))
                .then(() => (description.icon ? ours.entryPoint.setIcon(description.icon) : undefined))
                .catch((err) => logger.warn('entry point text/icon: ' + (err && err.message))))
            .then(() => ours.setAvailability('ENABLED'))
            .then(() => logger.info('entry point ' + description.name + ' ENABLED'));
    }

    _onEntryPointExecute(uuid) {
        if (this._shutdownPromise || !this.rhmiApplication || !uuid) return Promise.resolve();
        this._sawForeground = true;
        this._setVisible(true);
        return Promise.resolve(this.rhmiApplication.openEntryState(uuid))
            .catch((err) => logger.warn('openEntryState failed: ' + (err && err.message)));
    }

    /* ---- which page ---- */
    /* At start the renderer's answer decides the first page. */
    _rendererAnswer() {
        return new Promise((resolve) => {
            const timer = setTimeout(resolve, RENDERER_WAIT_MS);
            const done = () => { clearTimeout(timer); resolve(); };
            this._screen.once('mode', done);
            this._screen.gpu.once('ready', () => setImmediate(done));
            this._screen.connect();
        });
    }

    /* The tile opens ui's state from now on; on the screen, it moves there now. */
    _useUi(ui) {
        if (ui === this._ui || this._shutdownPromise) return;
        logger.info('page: ' + ui);
        this._ui = ui;
        this._written = {};
        this._proxyShown = {};
        this._render();
        if (!this._entryUuid) return;
        const state = this._states[ui];
        Promise.resolve(this.rhmiApplication.mapEntryState(this._entryUuid, state))
            .then(() => (this._visible ? this.rhmiApplication.openState(state) : undefined))
            .catch((err) => logger.warn('page ' + ui + ': ' + (err && err.message)));
    }

    /* The controller for the page drawn in our own state (screen.js frontCcu). */
    _watchController() {
        let proxy = null;
        Promise.resolve()
            .then(() => require('oap-sdk/src/someip/someipBuilders').buildTypedProxy(CONTROLLER, '1'))
            .then((p) => { proxy = p; return p.init(); })
            .then(() => (proxy.waitUntilAvailable ? proxy.waitUntilAvailable() : undefined))
            .then(() => proxy.statusRotaryEncoderState.subscribe((s) => {
                try { this._screen.frontCcu(s); } catch (err) { logger.warn('controller: ' + err.message); }
            }))
            .catch((err) => logger.warn('controller not read: ' + (err && err.message)));
    }

    /* ---- visibility ---- */
    _onStateVisible(i, visible) {
        this._statesShown[i] = visible;
        clearTimeout(this._hideTimer);
        if (visible) {
            this._sawForeground = true;
            this._setVisible(true);
        } else if (!this._anyShown()) {
            /* between our two states, both are gone for a moment */
            this._hideTimer = setTimeout(() => this._setVisible(false), HIDE_SETTLE_MS);
        }
    }

    _anyShown() { return Object.keys(this._statesShown).some((k) => this._statesShown[k]); }

    _setVisible(visible) {
        /* the HMI's speller over the page: we are still in use */
        if (this._shutdownPromise || this._visible === visible || (!visible && this._spelling)) return;
        this._visible = visible;
        logger.info('app ' + (visible ? 'visible' : 'hidden'));
        if (this._dme) { if (visible) this._dme.show(); else this._dme.hide(); }
        if (visible && this._screen) this._screen.reset();
        this._reportVisibilityStatus(visible);
    }

    _reportVisibilityStatus(visible) {
        if (!this._initialized || !this._appStatusService) return;
        const reports = visible ? [this.registerActive(), this.registerHmiVisible()]
            : [this.unregisterHmiVisible(), this.registerInactive()];
        reports.forEach((report) => Promise.resolve(report).catch((err) =>
            logger.warn('app status report failed: ' + (err && err.message))));
    }

    /* ---- the drawn page ---- */
    _model() {
        const dme = this._dme, naming = this._screen && this._screen.section === 'configure' && this._note !== NOTE;
        return { names: this._settings.names, map: dme.map, flap: dme.flap, cooling: dme.cooling, busy: dme.busy,
            status: naming ? { text: this._note, bad: false } : { text: dme.statusText(), bad: dme.trouble() } };
    }

    _act(act) {
        if (act.do === 'set') this._choose(act.kind, act.value);
        else if (act.do === 'rename') this._rename(act.map);
        else if (act.do === 'clear') this._clearNames();
    }

    /* The invisible button under item i; label null: none there. */
    _writeProxy(mode, i, label) {
        const name = proxyName(mode, i), comp = this._components[name];
        if (label !== null) this._write(name, label);
        const shown = label !== null;
        if (this._proxyShown[name] === shown) return;
        this._proxyShown[name] = shown;
        Promise.resolve().then(() => comp.setVisible(shown)).catch((err) => logger.warn(name + ': ' + (err && err.message)));
    }

    /* ---- what the rows do ---- */
    _choose(kind, row) {
        /* 'change' renders the busy state; the end renders what the car says */
        this._dme.set(kind, row).then(() => {
            delete this._written['selected:' + N[kind]];
            this._render();
        }).catch((err) => logger.warn(kind + ': ' + (err && err.message)));
    }

    _openSettings() {
        this._note = NOTE;
        this._render();
        Promise.resolve(this.rhmiApplication.openState(this._settingsState))
            .catch((err) => logger.warn('openState failed: ' + (err && err.message)));
    }

    _rename(map) {
        if (this._spelling) return;
        this._spelling = true;
        this._screen.suspend(true);
        spell(this, 'Name for map ' + (map + 1)).then((text) => {
            if (text === null) return;
            const kept = this._settings.rename(map, text);
            this._note = !kept ? 'Named, but it could not be saved.'
                : this._settings.names[map] ? 'Saved: map ' + (map + 1) + ' is now ' + this._settings.names[map] + '.' : 'Map ' + (map + 1) + ' has no name now.';
        }).catch((err) => {
            logger.warn('speller: ' + (err && err.message));
            this._note = 'The keyboard did not open. Try again.';
        }).then(() => {
            this._spelling = false;
            this._screen.suspend(false);
            this._namesChanged();
            /* HOME pressed on the speller: no state of ours came back */
            clearTimeout(this._hideTimer);
            this._hideTimer = setTimeout(() => {
                if (Object.keys(this._statesShown).length && !this._anyShown()) this._setVisible(false);
            }, HIDE_SETTLE_MS);
        });
    }

    _clearNames() {
        this._note = this._settings.resetNames() ? 'All names cleared.' : 'Cleared, but it could not be saved.';
        this._namesChanged();
    }

    _namesChanged() {
        /* the closed drop-down takes its item's new text with its selection */
        delete this._written['selected:' + N.map];
        this._render();
    }

    /* ---- rendering ---- */
    _put(key, value, what, write) {
        if (this._written[key] === value) return;
        this._written[key] = value;
        Promise.resolve().then(write).catch((err) => logger.warn(what + ' render failed: ' + (err && err.message)));
    }

    _write(name, text) {
        const t = oneRow(text);
        this._put('text:' + name, t, name, () => this._components[name].setValue(0, 'Text', t, 'Text'));
    }

    _writeDropDown(kind) {
        const name = N[kind], comp = this._components[name], dme = this._dme, now = dme[kind];
        const busy = dme.busy && dme.busy.kind === kind;
        const head = HEADS[kind], from = now.from;
        const header = busy ? head[0] : now.value === null ? head[1] + ' (unknown)'
            : from === 'last' ? head[1] + ' (last set)' : from === 'old' ? head[1] + ' (last read)' : head[0];
        this._put('header:' + name, header, name, () => comp.setValue('HeaderText', header, 'Text'));
        const selected = busy ? dme.busy.value : now.value === null ? 0 : now.value;
        this._put('selected:' + name, selected, name, () => comp.setValue('SelectedItem', selected, 'UInt'));
    }

    _render() {
        if (!this._state || this._shutdownPromise) return;
        const dme = this._dme;
        if (this._screen) this._screen.render();
        this._write(N.status, dme.statusText());
        NAMES.forEach((name, map) => {
            const label = this._settings.label(map);
            this._put('item:' + map, label, N.map, () => this._components[N.map].setValue(map, 'ItemText', label, 'Text'));
            this._write(name, 'Map ' + (map + 1) + (this._settings.names[map] ? ': ' + label : ''));
        });
        KINDS.forEach((kind) => this._writeDropDown(kind));
        this._write(N.note, this._note);
    }

    /* ---- shutdown ---- */
    /* Nothing is undone in the engine computer: what was set stays set. */
    _handleShutdown(reason) {
        if (this._shutdownPromise) return this._shutdownPromise;
        logger.info('mhd_control shutdown: ' + JSON.stringify(reason));
        clearTimeout(this._hideTimer);
        if (this._dme) this._dme.stop();
        if (this._link) this._link.stop();
        if (this._screen) this._screen.close();
        this._shutdownPromise = Promise.resolve()
            .then(() => this.destroyBundles().catch((err) => logger.info('destroyBundles: ' + (err && err.message))))
            .then(() => process.exit(0));
        return this._shutdownPromise;
    }
}

const app = new MhdControlApp();
app.start().catch((err) => {
    /* Stays resident so the manager can stop or restart it. */
    logger.error('mhd_control failed to start: ' + (err && err.message));
});
