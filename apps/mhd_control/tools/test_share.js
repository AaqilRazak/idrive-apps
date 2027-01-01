// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* The flap for other apps (src/settings.js share): written once per change, nothing but 0..2, no error where it cannot be written. */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mhd-share-')), file = path.join(dir, 's.json');
process.env.MHD_CONTROL_SHARE = file;
const { Settings } = require('../src/settings.js');
const s = Object.create(Settings.prototype); let warned = 0; s.log = { warn() { warned++; } };
assert.strictEqual(s.share(1), true); assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { v: 1, flap: 1 });
assert.strictEqual(s.share(1), false, 'the same again is not written'); [null, undefined, 3, -1, 1.5, '1'].forEach((v) => assert.strictEqual(s.share(v), false));
assert.strictEqual(s.share(2), true); assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).flap, 2); assert.deepStrictEqual(fs.readdirSync(dir), ['s.json']);
process.env.MHD_CONTROL_SHARE = path.join(dir, 'none', 's.json'); assert.strictEqual(s.share(0), false); assert.strictEqual(warned, 1);
fs.unlinkSync(file); fs.rmdirSync(dir); console.log('share: all checks pass');
