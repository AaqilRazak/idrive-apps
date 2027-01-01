// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/**
 * The names of the four maps and what was set last, kept in the app's data
 * folder (it survives an update of the app). Written whole to a temporary
 * file, then renamed, so a cut of the power leaves the old file or the new.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const NAME_CHARS = 24;
const FILE = 'mhd_control.json';

/* Plain ASCII, one line: what the HMI shows reliably. */
function cleanName(text) {
    return String(text === undefined || text === null ? '' : text).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\x20-\x7e]+/g, ' ').replace(/ +/g, ' ').trim().slice(0, NAME_CHARS).trim();
}

const small = (v, n) => (Number.isInteger(v) && v >= 0 && v < n ? v : null);

class Settings {
    constructor(log, dirs) {
        this.log = log;
        this.names = ['', '', '', ''];
        this.last = { flap: null, map: null };
        this._dirs = dirs || [process.env.MHD_CONTROL_DATA, path.join(__dirname, '..', '..', 'data')].filter(Boolean);
        this._load();
    }

    _load() {
        for (const dir of this._dirs) {
            let raw = null;
            try { raw = fs.readFileSync(path.join(dir, FILE), 'utf8'); } catch (e) { continue; }
            try {
                const d = JSON.parse(raw);
                this.names = this.names.map((_, i) => cleanName(d.names && d.names[i]));
                this.last = { flap: small(d.last && d.last.flap, 3), map: small(d.last && d.last.map, 4) };
                return;
            } catch (e) { this.log.warn('settings: ' + e.message); }
        }
    }

    /* true: kept */
    _save() {
        const text = JSON.stringify({ names: this.names, last: this.last }, null, 1) + '\n';
        for (const dir of this._dirs) {
            const file = path.join(dir, FILE);
            try {
                if (!fs.existsSync(dir)) fs.mkdirSync(dir);
                fs.writeFileSync(file + '.tmp', text);
                fs.renameSync(file + '.tmp', file);
                return true;
            } catch (e) { this.log.warn('settings not kept in ' + path.basename(dir) + ': ' + e.message); }
        }
        return false;
    }

    /* map 0..3; an empty name is "Map n" again */
    rename(map, text) {
        this.names[map] = cleanName(text);
        return this._save();
    }

    resetNames() {
        this.names = ['', '', '', ''];
        return this._save();
    }

    /* The flap for other apps (the M340i Cluster theme's Setup page): a small file in
     * memory, gone with a restart, written when it is set here or read from the
     * engine computer. Nobody has to answer, and nothing is asked for it. */
    share(flap) {
        if (!Number.isInteger(flap) || flap < 0 || flap > 2 || flap === this._shared) return false;
        const file = process.env.MHD_CONTROL_SHARE || '/dev/shm/mhd_control.state.json';
        try {
            fs.writeFileSync(file + '.tmp', JSON.stringify({ v: 1, flap: flap }), { mode: 0o644 });
            fs.renameSync(file + '.tmp', file);
            this._shared = flap;
            return true;
        } catch (e) { this.log.warn('flap not shared: ' + e.message); return false; }
    }

    saveLast(last) {
        this.last = { flap: last.flap, map: last.map };
        return this._save();
    }

    /* its name, or "Map n" */
    label(map) { return this.names[map] || 'Map ' + (map + 1); }
}

module.exports = { Settings, cleanName, NAME_CHARS };
