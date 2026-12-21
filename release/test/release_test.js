#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/**
 * The release tooling's tool fields: a tool's component.json `requires`,
 * `mguHmi` and `uninstallable` reach its catalog entry, which the catalog
 * check accepts; its
 * artifact's component.json keeps what the deploy tool reads (`activate`,
 * `deactivate`, `mguHmi`, `keepRunning`, ...) and leaves `requires` and
 * `uninstallable` to the catalog, as mgu-store's `deploy/hu artifact`; a malformed
 * `requires` or `mguHmi` is refused; the build tree takes each submodule at
 * the commit HEAD records, and refuses one its checkout lacks; and this
 * repository's Cast chain is declared: the app (for iDrive 7) requires
 * vizualyse-cast, which requires a hook-running deploy tool, cluster-render,
 * mgu-python and mgu-uplink, routes its internet uid through the uplink and
 * removes its firewall rule on removal; both are removable.
 *
 *   node release/test/release_test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const cp = require('child_process');
const { buildArtifact } = require('../tool_artifact.js');
const { components, catalogEntry, exportHead } = require('../release.js');
const catalog = require('../catalog.js');

/* The members of a tgz the packer wrote (ustar), by name. */
function untgz(file) {
    const tar = zlib.gunzipSync(fs.readFileSync(file));
    const out = {};
    for (let off = 0; off + 512 <= tar.length;) {
        const name = tar.toString('utf8', off, off + 100).replace(/\0.*$/, '');
        if (!name) {
            break;
        }
        const size = parseInt(tar.toString('utf8', off + 124, off + 136).replace(/\0.*$/, '').trim(), 8);
        out[name] = tar.slice(off + 512, off + 512 + size);
        off += 512 + Math.ceil(size / 512) * 512;
    }
    return out;
}

const tests = [];
function test(name, fn) {
    tests.push({ name, fn });
}

function fixtureTool(root, c) {
    const dir = path.join(root, 'native', c.id);
    fs.mkdirSync(path.join(dir, 'systemd'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'hook.js'), 'console.log("{}");\n');
    fs.writeFileSync(path.join(dir, 'systemd', `${c.id}.service`), '[Service]\nExecStart=/bin/true\n');
    fs.writeFileSync(path.join(dir, 'component.json'), JSON.stringify(c, null, 2));
    return dir;
}

const FIXTURE = {
    id: 'fixture-tool',
    kind: 'tool',
    version: '1.2.3',
    title: 'Fixture',
    requires: { 'cluster-render': '0.1.0', 'mgu-deploy': '0.7.0' },
    mguHmi: ['ID7'],
    uninstallable: true,
    keepRunning: true,
    activate: ['node', 'hook.js', 'activate'],
    deactivate: ['node', 'hook.js', 'deactivate'],
    files: [{ path: 'hook.js', mode: '0644' }],
    units: [{ name: 'fixture-tool.service', from: 'systemd/fixture-tool.service' }],
    restart: ['fixture-tool.service']
};

test('a tool artifact keeps the fields the deploy tool reads', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mgu-rel-test-'));
    const dir = fixtureTool(root, FIXTURE);
    const out = buildArtifact(dir, path.join(root, 'out'));
    const m = JSON.parse(untgz(out)['component.json'].toString('utf8'));
    assert.deepStrictEqual(m.activate, FIXTURE.activate);
    assert.deepStrictEqual(m.deactivate, FIXTURE.deactivate);
    assert.deepStrictEqual(m.mguHmi, ['ID7']);
    assert.strictEqual(m.keepRunning, true);
    assert.strictEqual(m.requires, undefined, 'the catalog\'s');
    assert.strictEqual(m.uninstallable, undefined, 'the catalog\'s');
    assert.strictEqual(m.mguProvides, undefined, 'only fields the tool sets');
    assert.deepStrictEqual(m.files.map((f) => f.path), ['hook.js']);
});

test('a tool catalog entry carries requires, mguHmi and uninstallable; the catalog check accepts it', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mgu-rel-test-'));
    fs.mkdirSync(path.join(root, 'apps'));
    fixtureTool(root, FIXTURE);
    const c = components(root).find((x) => x.id === 'fixture-tool');
    const artifact = buildArtifact(path.join(root, 'native', 'fixture-tool'), path.join(root, 'out'));
    const entry = catalogEntry(c, artifact);
    assert.deepStrictEqual(entry.requires, FIXTURE.requires);
    assert.deepStrictEqual(entry.mguHmi, ['ID7']);
    assert.strictEqual(entry.uninstallable, true);
    const parsed = catalog.parse(JSON.stringify({ schema: 2, components: [entry] }));
    assert.deepStrictEqual(parsed.components[0].requires, FIXTURE.requires);
});

test('a malformed requires, mguHmi or uninstallable is refused', () => {
    [{ requires: { 'cluster-render': '0.1' } }, { requires: ['cluster-render'] }, { mguHmi: ['ID9'] }, { mguHmi: [] }, { uninstallable: 'yes' }]
        .forEach((bad) => {
            const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mgu-rel-test-'));
            fs.mkdirSync(path.join(root, 'apps'));
            fixtureTool(root, Object.assign({}, FIXTURE, bad));
            assert.throws(() => components(root), /requires|mguHmi|uninstallable/, JSON.stringify(bad));
        });
});

test('the build tree holds a submodule at its recorded commit; one its checkout lacks is an error', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mgu-rel-test-'));
    const g = (cwd, args) => cp.execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false']
        .concat(args), { cwd, encoding: 'utf8' }).trim();
    const sub = path.join(root, 'sub');
    fs.mkdirSync(sub);
    g(sub, ['init', '-q']);
    fs.writeFileSync(path.join(sub, 'lib.txt'), 'one\n');
    g(sub, ['add', 'lib.txt']);
    g(sub, ['commit', '-q', '-m', 'one']);
    const one = g(sub, ['rev-parse', 'HEAD']);
    const main = path.join(root, 'main');
    fs.mkdirSync(main);
    g(main, ['init', '-q']);
    fs.writeFileSync(path.join(main, 'a.txt'), 'a\n');
    g(main, ['add', 'a.txt']);
    g(main, ['update-index', '--add', '--cacheinfo', `160000,${one},third_party/lib`]);
    g(main, ['commit', '-q', '-m', 'main']);
    fs.mkdirSync(path.join(main, 'third_party'));
    fs.renameSync(sub, path.join(main, 'third_party', 'lib'));
    // the checkout moves on: HEAD's commit is what is built
    fs.writeFileSync(path.join(main, 'third_party', 'lib', 'lib.txt'), 'two\n');
    g(path.join(main, 'third_party', 'lib'), ['commit', '-q', '-am', 'two']);
    const dir = exportHead(main);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'a\n');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'third_party', 'lib', 'lib.txt'), 'utf8'), 'one\n');
    g(main, ['update-index', '--cacheinfo', `160000,${'1'.repeat(40)},third_party/lib`]);
    g(main, ['commit', '-q', '-m', 'a commit the checkout lacks']);
    assert.throws(() => exportHead(main), /git archive 1{40} in third_party\/lib failed/);
});

test('the Cast chain: app -> vizualyse-cast -> the deploy tool, cluster-render, mgu-python, mgu-uplink and the tools\' bus', () => {
    const all = components();
    const byId = (id) => all.find((c) => c.id === id);
    const app = byId('vizualyse_cast');
    const tool = byId('vizualyse-cast');
    assert.ok(app && tool, 'both are releasable');
    assert.deepStrictEqual(app.mguHmi, ['ID7']);
    assert.deepStrictEqual(Object.keys(app.requires), ['vizualyse-cast']);
    assert.ok(catalog.compareVersions(tool.version, app.requires['vizualyse-cast']) >= 0,
        'the tool meets the app\'s requirement');
    assert.deepStrictEqual(Object.keys(tool.requires), ['mgu-deploy', 'cluster-render', 'mgu-python', 'mgu-uplink', 'vizualyse-bus'],
        'the deploy tool installs first');
    const bus = byId('vizualyse-bus');
    assert.ok(bus && catalog.compareVersions(bus.version, tool.requires['vizualyse-bus']) >= 0, 'the bus is releasable and meets the requirement');
    assert.deepStrictEqual(tool.mguHmi, ['ID7']);
    const c = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'native', 'vizualyse-cast', 'component.json'), 'utf8'));
    // the proxy's uid gets the uplink; root never does
    assert.strictEqual(c.internet, true);
    assert.deepStrictEqual(c.uids, [12999]);
    // the in-memory firewall rule goes with the tool
    assert.deepStrictEqual(c.deactivate, ['node', 'firewall.js', 'remove']);
    assert.ok(c.files.some((f) => f.path === 'firewall.js'), 'the hook ships');
    // ffmpeg is fetched at build, pinned, and executable on the unit; since
    // 0.4.5 the build also makes cast-turncard (turncard/build.sh, in Docker)
    assert.deepStrictEqual(c.build, ['sh', 'tools/build.sh']);
    const buildSh = fs.readFileSync(path.join(__dirname, '..', '..', 'native', 'vizualyse-cast', 'tools', 'build.sh'), 'utf8');
    assert.ok(/node tools\/fetch_ffmpeg\.js/.test(buildSh) && /sh turncard\/build\.sh build/.test(buildSh), 'the build fetches ffmpeg and makes cast-turncard');
    assert.ok(c.files.some((f) => f.path === 'cast-turncard' && f.mode === '0755' && f.from === 'build/cast-turncard'), 'the turn card source ships, executable');
    assert.ok(c.files.some((f) => f.path === 'LICENSE-Apache-2.0.txt'), 'Roboto\'s licence (the card\'s font) ships with it');
    // every module the tool's scripts require ships with it
    const shipped = new Set(c.files.map((f) => f.path));
    c.files.filter((f) => /\.js$/.test(f.path) && /^src\//.test(f.from)).forEach((f) => {
        const text = fs.readFileSync(path.join(__dirname, '..', '..', 'native', 'vizualyse-cast', f.from), 'utf8');
        (text.match(/require\('\.\/[^']+'\)/g) || []).forEach((r) => {
            const mod = r.slice(11, -2);
            assert.ok(shipped.has(mod), f.path + ' requires ' + mod + ', which the kit does not ship');
        });
    });
    assert.ok(c.files.some((f) => f.path === 'ffmpeg' && f.mode === '0755'));
    assert.ok(c.files.some((f) => f.path === 'ffmpeg-GPLv3.txt'), 'ffmpeg\'s licence ships with it');
    assert.ok(c.files.some((f) => f.path === 'THIRD-PARTY.md'), 'the third-party notice ships with it');
    assert.deepStrictEqual(c.recmgr, ['vizualyse-cast']);
    assert.strictEqual(app.uninstallable, true);
    assert.strictEqual(tool.uninstallable, true);
});

let failed = 0;
tests.forEach((t) => {
    try {
        t.fn();
        console.log(`ok   ${t.name}`);
    } catch (e) {
        failed++;
        console.log(`FAIL ${t.name}\n     ${e && e.stack}`);
    }
});
console.log(`${tests.length - failed}/${tests.length} passed`);
process.exitCode = failed ? 1 : 0;
