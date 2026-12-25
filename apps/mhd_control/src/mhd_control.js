// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/**
 * mhd_control - MHD Control: the exhaust flap, the engine map and max
 * cooling of an MHD+ tuned engine computer, on one iDrive page.
 *
 * The page (LT_State_Wide): the status; a picture of the engine computer
 * with its map, the cooling fan and the exhaust with its flap, as they are
 * now; three drop-downs (Exhaust flap, Engine map, Max cooling); Settings,
 * a second state where each map gets a name through the HMI's own speller.
 *
 * What is chosen goes to the engine computer once (mhd_dme.js), which keeps
 * it: the app has nothing to repeat and need not run. The page shows what
 * the engine computer reports, not what was pressed. It is asked only while
 * the page shows.
 *
 * The structure (lifecycle, entry point, presses, texts) follows this
 * repository's vizualyse_cluster by Yousaf Khan, after Robert Nisipeanu's
 * apps; the picture's handling follows vizualyse_cast's QR code.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const OnlineApp = require('oap-sdk/src/core/OnlineApp.js');
const logging = require('oap-sdk/src/logging/logging');
const { DmeLink } = require('./dme_link.js');
const { MhdDme } = require('./mhd_dme.js');
const { Settings, NAME_CHARS } = require('./settings.js');
const { spell } = require('./speller.js');
const { picture, tilesFor } = require('./pictures.js');

const logger = logging.getSDKLogger();

const STATE_NAME = 'ST_OnlineApps_MhdControl';
const SETTINGS_NAME = 'ST_OnlineApps_MhdControlSettings';
const N = { status: 'mhdStatus', picture: 'mhdPicture', flap: 'mhdFlap', map: 'mhdMap', cooling: 'mhdCooling', settings: 'mhdSettings',
    note: 'mhdSettingsNote', name1: 'mhdName1', name2: 'mhdName2', name3: 'mhdName3', name4: 'mhdName4', reset: 'mhdNamesReset' };
const NAMES = [N.name1, N.name2, N.name3, N.name4];
/* the drop-down's heading, long and, before "(...)", short: its column holds about 18 characters */
const HEADS = { flap: ['Exhaust flap', 'Flap'], map: ['Engine map', 'Map'], cooling: ['Max cooling', 'Cooling'] };
const KINDS = Object.keys(HEADS);
const NOTE = 'Press a map to give it a name (up to ' + NAME_CHARS + ' characters).';
const PRESS_DEDUPE_MS = 400;
const HIDE_SETTLE_MS = 1500;            // a state gone this long with no other of ours: the page was left
const ROW_CHARS = 90;
const PICTURE_PREFIX = 'mhd_';
const PICTURE_TRIES = 5;               // then the page goes without

function oneRow(line) {
    const flat = String(line || '').replace(/\s+/g, ' ');
    return flat.length > ROW_CHARS ? flat.slice(0, ROW_CHARS - 3) + '...' : flat;
}

/* RHMI event values arrive as booleans, or as 1/0 on some HMIs. */
function isTrue(raw) {
    return raw === true || raw === 'true' || raw === 1 || raw === '1';
}

/* The HMI reads the picture as another user: a folder of ours it can open. */
function pictureDir() {
    return process.env.MHD_PICTURE_DIR || '/dev/shm/mhd_control_' + (process.getuid ? process.getuid() : 0);
}

class MhdControlApp extends OnlineApp {
    constructor() {
        super();
        this._state = null;
        this._settingsState = null;
        this._components = {};
        this._actionById = {};
        this._lastPress = {};
        this._written = {};
        this._visible = false;
        this._sawForeground = false;
        this._statesShown = {};
        this._hideTimer = null;
        this._spelling = false;
        this._picture = { key: null, file: null, count: 0, failed: 0, chain: Promise.resolve() };
        this._shutdownPromise = null;
        this._settings = new Settings(logger);
        this._link = null;
        this._dme = null;
        this._note = NOTE;

        this.on('initialized', () => {
            this._appInitialized()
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
        this._dme.on('change', () => this._render());
        this._clearPictures();
        return this._setupRhmi()
            .then(() => this._registerEntryPoints())
            .then(() => {
                if (foregroundStart) this.registerActive();
                return this.initialized();
            })
            .then(() => {
                this._link.open();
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
        this._bind(N.reset, () => {
            this._note = this._settings.resetNames() ? 'All names cleared.' : 'Cleared, but it could not be saved.';
            this._namesChanged();
        });
        rhmi.on('userEvent', (ev) => {
            const entry = ev && ev.eventType === 'ACTION' && this._actionById[Number(ev.sourceId)];
            if (entry) this._press(entry.name, entry.handler);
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
            this._picture.key = null;
            this._render();
        });
        [this._state, this._settingsState].forEach((state, i) => state.on('visible', (event) => this._onStateVisible(i, isTrue(event && event.visible))));
        return Promise.resolve(this._state.updateResources())
            .then(() => Promise.resolve(this._settingsState.updateResources && this._settingsState.updateResources()))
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
            .then(() => this.rhmiApplication.mapEntryState(description.uuid, this._state))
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

    /* ---- visibility ---- */
    _onStateVisible(i, visible) {
        this._statesShown[i] = visible;
        clearTimeout(this._hideTimer);
        if (visible) {
            this._sawForeground = true;
            this._setVisible(true);
        } else if (!this._statesShown[0] && !this._statesShown[1]) {
            /* between our two states, both are gone for a moment */
            this._hideTimer = setTimeout(() => this._setVisible(false), HIDE_SETTLE_MS);
        }
    }

    _setVisible(visible) {
        /* the HMI's speller over the page: we are still in use */
        if (this._shutdownPromise || this._visible === visible || (!visible && this._spelling)) return;
        this._visible = visible;
        logger.info('app ' + (visible ? 'visible' : 'hidden'));
        if (this._dme) { if (visible) this._dme.show(); else this._dme.hide(); }
        this._reportVisibilityStatus(visible);
    }

    _reportVisibilityStatus(visible) {
        if (!this._initialized || !this._appStatusService) return;
        const reports = visible ? [this.registerActive(), this.registerHmiVisible()]
            : [this.unregisterHmiVisible(), this.registerInactive()];
        reports.forEach((report) => Promise.resolve(report).catch((err) =>
            logger.warn('app status report failed: ' + (err && err.message))));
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
        spell(this, 'Name for map ' + (map + 1)).then((text) => {
            if (text === null) return;
            const kept = this._settings.rename(map, text);
            this._note = !kept ? 'Named, but it could not be saved.'
                : this._settings.names[map] ? 'Saved: ' + this._settings.label(map) : 'Map ' + (map + 1) + ' has no name now.';
        }).catch((err) => {
            logger.warn('speller: ' + (err && err.message));
            this._note = 'The keyboard did not open. Try again.';
        }).then(() => {
            this._spelling = false;
            this._namesChanged();
            /* HOME pressed on the speller: no state of ours came back */
            clearTimeout(this._hideTimer);
            this._hideTimer = setTimeout(() => {
                const seen = Object.keys(this._statesShown).length > 0;
                if (seen && !this._statesShown[0] && !this._statesShown[1]) this._setVisible(false);
            }, HIDE_SETTLE_MS);
        });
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
        this._write(N.status, dme.statusText());
        NAMES.forEach((name, map) => {
            const label = this._settings.label(map);
            this._put('item:' + map, label, N.map, () => this._components[N.map].setValue(map, 'ItemText', label, 'Text'));
            this._write(name, label);
        });
        KINDS.forEach((kind) => this._writeDropDown(kind));
        this._write(N.note, this._note);
        this._showPicture(tilesFor({ map: dme.map.value, cooling: dme.cooling.value, flap: dme.flap.value }));
    }

    /* A new file for each new picture (the HMI does not load a path again),
     * the old one released once the new one shows. */
    _showPicture(tiles) {
        const p = this._picture, key = tiles.join(' '), rhmi = this.rhmiApplication;
        if (p.key === key || p.failed >= PICTURE_TRIES) return;
        p.key = key;
        p.chain = p.chain.then(() => {
            if (p.key !== key) return undefined;            // a newer one waits already
            const bundle = rhmi.getResourceBundle(), old = p.file, dir = pictureDir();
            if (!fs.existsSync(dir)) fs.mkdirSync(dir);
            fs.chmodSync(dir, 0o755);
            p.count++;
            const file = path.join(dir, PICTURE_PREFIX + Date.now() + '_' + p.count + '.png');
            fs.writeFileSync(file, picture(tiles));
            fs.chmodSync(file, 0o644);
            return Promise.resolve(bundle.createResourceHandles([file]))
                .then(() => this._components[N.picture].setValue(0, 'Graphic', file, 'ResourceId'))
                .then(() => rhmi.flush())
                .then(() => {
                    p.file = file;
                    p.failed = 0;
                    return old ? this._retirePicture(bundle, old) : undefined;
                }, (err) => this._retirePicture(bundle, file).then(() => { throw err; }));
        }).catch((err) => {
            if (p.key === key) p.key = null;
            p.failed++;
            logger.warn('picture failed: ' + (err && err.message));
        });
    }

    _retirePicture(bundle, file) {
        return Promise.resolve()
            .then(() => bundle.destroyResourceHandles([file]))
            .catch((err) => logger.warn('picture handle ' + path.basename(file) + ': ' + (err && err.message)))
            .then(() => { try { fs.unlinkSync(file); } catch (e) { /* gone already */ } });
    }

    /* pictures an earlier run left behind */
    _clearPictures() {
        try {
            const dir = pictureDir();
            fs.readdirSync(dir).filter((f) => f.startsWith(PICTURE_PREFIX)).forEach((f) => fs.unlinkSync(path.join(dir, f)));
        } catch (e) { /* no folder yet */ }
    }

    /* ---- shutdown ---- */
    /* Nothing is undone in the engine computer: what was set stays set. */
    _handleShutdown(reason) {
        if (this._shutdownPromise) return this._shutdownPromise;
        logger.info('mhd_control shutdown: ' + JSON.stringify(reason));
        clearTimeout(this._hideTimer);
        if (this._dme) this._dme.stop();
        if (this._link) this._link.stop();
        const bundle = this.rhmiApplication && this.rhmiApplication.getResourceBundle();
        this._shutdownPromise = Promise.resolve()
            .then(() => (this._picture.file && bundle ? this._retirePicture(bundle, this._picture.file) : undefined))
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
