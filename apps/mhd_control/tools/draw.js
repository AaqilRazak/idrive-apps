// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* Draws the page's tiles and the tile icon, all from the shapes below, with
 * a Chrome on this computer, and writes src/tiles.js (each tile's RGBA
 * pixels, deflated, base64). Run it only to change a drawing: its output is
 * committed, the build does not need Chrome.
 *   node tools/draw.js <icon.png>        (CHROME=<path> for another Chrome) */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const H = 210;
const ORANGE = '#ff6a13', ICE = '#5cc8ff', GREY = '#8c9299', DIM = '#565b61', LINE = '#c9ced4', RED = '#ff4b3a';
const FONT = 'font-family="Helvetica Neue, Helvetica, Arial, sans-serif"';
const text = (x, y, size, fill, s, more) => `<text x="${x}" y="${y}" ${FONT} font-size="${size}" fill="${fill}" ${more || ''}>${s}</text>`;

/* ---- the engine computer: 380 wide ---- */
function ecu(map) {
    const on = map !== null, accent = on ? ORANGE : DIM;
    let fins = '', pins = '';
    for (let i = 0; i < 9; i++) fins += `<rect x="${96 + i * 23}" y="30" width="11" height="150" rx="3" fill="#2b2f34"/>`;
    for (let r = 0; r < 2; r++) for (let i = 0; i < 6; i++) pins += `<rect x="${41 + r * 13}" y="${59 + i * 16}" width="7" height="9" rx="1.5" fill="${accent}"/>`;
    return [380, `
<rect x="70" y="14" width="260" height="182" rx="16" fill="url(#metal)" stroke="${LINE}" stroke-width="3"/>
${fins}
<circle cx="88" cy="32" r="6" fill="#111" stroke="${GREY}" stroke-width="2"/><circle cx="312" cy="32" r="6" fill="#111" stroke="${GREY}" stroke-width="2"/>
<circle cx="88" cy="178" r="6" fill="#111" stroke="${GREY}" stroke-width="2"/><circle cx="312" cy="178" r="6" fill="#111" stroke="${GREY}" stroke-width="2"/>
<path d="M30 48 h40 v114 h-40 a8 8 0 0 1 -8 -8 v-98 a8 8 0 0 1 8 -8z" fill="#17191c" stroke="${LINE}" stroke-width="3"/>${pins}
<rect x="118" y="46" width="172" height="118" rx="10" fill="#0d0f11" stroke="${accent}" stroke-width="3"/>
${text(134, 76, 22, GREY, 'MAP', 'letter-spacing="3"')}
${text(210, 151, on ? 88 : 80, on ? '#ffffff' : DIM, on ? map + 1 : '-', 'text-anchor="middle" font-weight="700"')}
<circle cx="272" cy="68" r="6" fill="${on ? ORANGE : '#33373b'}"/>`];
}

/* ---- the cooling fan: 300 wide ---- */
function fan(on) {
    const c = on ? ICE : DIM, cx = 150, cy = 105;
    let blades = '', core = '', air = '';
    for (let i = 0; i < 7; i++) blades += `<path transform="rotate(${i * 360 / 7} ${cx} ${cy})" d="M${cx - 5} ${cy - 15} C${cx - 26} ${cy - 40} ${cx - 16} ${cy - 66} ${cx + 12} ${cy - 71} C${cx + 27} ${cy - 56} ${cx + 18} ${cy - 32} ${cx + 9} ${cy - 13}z" fill="${c}" fill-opacity="${on ? 0.95 : 0.75}"/>`;
    for (let i = 0; i < 14; i++) core += `<rect x="${57 + i * 13.8}" y="22" width="4" height="166" fill="#23272b"/>`;
    if (on) for (const [y, x] of [[62, 252], [105, 258], [148, 252]]) air += `<path d="M${x} ${y} q9 -12 18 0 t18 0" fill="none" stroke="${ICE}" stroke-width="6" stroke-linecap="round"/>`;
    return [300, `
<rect x="48" y="14" width="204" height="182" rx="14" fill="#15181b" stroke="${LINE}" stroke-width="3"/>${core}
<circle cx="${cx}" cy="${cy}" r="82" fill="#0b0d0f" stroke="${on ? ICE : GREY}" stroke-width="4"/>
${blades}<circle cx="${cx}" cy="${cy}" r="17" fill="#1d2125" stroke="${LINE}" stroke-width="3"/>${air}`];
}

/* ---- the exhaust, flap in the pipe, two tips: 520 wide ---- */
function exhaust(state) {
    const flow = { open: ORANGE, stock: ORANGE, closed: null, none: null }[state];
    const angle = { open: 0, stock: 42, closed: 90, none: 42 }[state];
    const plate = { open: '#ffffff', stock: '#ffffff', closed: RED, none: DIM }[state];
    const pipe = (w, col) => `<path d="M36 105 H330" stroke="${col}" stroke-width="${w}" fill="none"/><path d="M318 105 C352 105 350 56 392 56 H470 M318 105 C352 105 350 154 392 154 H470" stroke="${col}" stroke-width="${w - 14}" fill="none"/>`;
    let gas = '';
    if (flow) {
        const n = state === 'open' ? 7 : 3, o = state === 'open' ? 1 : 0.75;
        gas += `<path d="M46 105 H118" stroke="${flow}" stroke-width="${n * 3 + 3}" stroke-opacity="${o}" stroke-linecap="round" fill="none"/>`;
        gas += `<path d="M218 105 H322 C352 105 350 56 392 56 H462 M322 105 C352 105 350 154 392 154 H462" stroke="${flow}" stroke-width="${n * 2}" stroke-opacity="${o}" stroke-linecap="round" fill="none"/>`;
    } else if (state === 'closed') {
        gas += `<path d="M46 105 H128" stroke="${ORANGE}" stroke-width="12" stroke-opacity="0.75" stroke-linecap="round" fill="none"/>`;
    }
    const tip = (y) => `<rect x="446" y="${y - 27}" width="34" height="54" rx="6" fill="url(#chrome)"/><ellipse cx="481" cy="${y}" rx="10" ry="27" fill="#08090a" stroke="#f1f4f7" stroke-width="4"/>${flow ? `<ellipse cx="481" cy="${y}" rx="5" ry="${state === 'open' ? 19 : 10}" fill="${flow}" fill-opacity="${state === 'open' ? 1 : 0.7}"/>` : ''}`;
    let sound = '';
    if (state === 'open') for (const y of [56, 154]) sound += `<path d="M499 ${y - 13} q10 13 0 26" fill="none" stroke="${ORANGE}" stroke-width="5" stroke-linecap="round"/>`;
    return [520, `${pipe(58, '#d9dde1')}${pipe(52, '#2a2e33')}${gas}
<circle cx="170" cy="105" r="52" fill="#101214" stroke="${state === 'closed' ? RED : state === 'none' ? GREY : ORANGE}" stroke-width="5"/>
${state === 'open' ? `<path d="M124 92 H216 M124 118 H216" stroke="${ORANGE}" stroke-width="8" stroke-linecap="round"/>` : ''}
<g transform="rotate(${angle} 170 105)"><rect x="128" y="100" width="84" height="10" rx="5" fill="${plate}"/></g>
<circle cx="170" cy="105" r="9" fill="#101214" stroke="${plate}" stroke-width="4"/>
${tip(56)}${tip(154)}${sound}
${text(170, 194, 25, state === 'closed' ? RED : state === 'none' ? GREY : ORANGE, { open: 'OPEN', closed: 'CLOSED', stock: 'STOCK', none: '' }[state], 'text-anchor="middle" font-weight="700" letter-spacing="2"')}`];
}

const DEFS = `<defs><linearGradient id="metal" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#474c52"/><stop offset="1" stop-color="#1d2023"/></linearGradient>
<linearGradient id="chrome" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6f8fa"/><stop offset="0.45" stop-color="#7d848b"/><stop offset="0.55" stop-color="#4c5157"/><stop offset="1" stop-color="#cfd4d9"/></linearGradient></defs>`;

const DRAWN = { ecu_none: ecu(null), ecu_1: ecu(0), ecu_2: ecu(1), ecu_3: ecu(2), ecu_4: ecu(3), fan_off: fan(false), fan_on: fan(true),
    exhaust_none: exhaust('none'), exhaust_stock: exhaust('stock'), exhaust_open: exhaust('open'), exhaust_closed: exhaust('closed') };

/* the app's icon, white on nothing, 140 x 140: a chip with a tuning slider */
function icon() {
    let pins = '';
    for (const p of [46, 70, 94]) pins += `<path d="M${p} 12 V28 M${p} 112 V128 M12 ${p} H28 M112 ${p} H128" stroke="#fff" stroke-width="7" stroke-linecap="round"/>`;
    return `${pins}<rect x="28" y="28" width="84" height="84" rx="12" fill="none" stroke="#fff" stroke-width="7"/>
<path d="M46 56 H94 M46 84 H94" stroke="#fff" stroke-width="6" stroke-linecap="round"/><circle cx="80" cy="56" r="10" fill="#fff"/><circle cx="58" cy="84" r="10" fill="#fff"/>`;
}

/* 8-bit RGBA PNG -> pixels */
function decode(file) {
    const b = fs.readFileSync(file);
    let at = 8, w = 0, h = 0; const idat = [];
    while (at < b.length) {
        const len = b.readUInt32BE(at), type = b.toString('latin1', at + 4, at + 8), body = b.slice(at + 8, at + 8 + len);
        if (type === 'IHDR') {
            w = body.readUInt32BE(0); h = body.readUInt32BE(4);
            if (body[8] !== 8 || body[9] !== 6 || body[12]) throw new Error('not a plain RGBA PNG');
        }
        if (type === 'IDAT') idat.push(body);
        at += len + 12;
    }
    const raw = zlib.inflateSync(Buffer.concat(idat)), n = w * 4, px = Buffer.alloc(n * h);
    for (let y = 0; y < h; y++) {
        const f = raw[y * (n + 1)];
        for (let i = 0; i < n; i++) {
            const a = i >= 4 ? px[y * n + i - 4] : 0, u = y ? px[(y - 1) * n + i] : 0, c = i >= 4 && y ? px[(y - 1) * n + i - 4] : 0;
            const pa = Math.abs(u - c), pb = Math.abs(a - c), pc = Math.abs(a + u - 2 * c);
            const add = [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f];
            px[y * n + i] = raw[y * (n + 1) + 1 + i] + add;
        }
    }
    return { w, h, px };
}

function render(w, h, body) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'draw-'));
    const html = path.join(dir, 'a.html'), out = path.join(dir, 'a.png');
    fs.writeFileSync(html, `<!doctype html><style>*{margin:0}svg{display:block}</style><svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${DEFS}${body}</svg>`);
    execFileSync(CHROME, ['--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--default-background-color=00000000',
        '--user-data-dir=' + path.join(dir, 'profile'), '--window-size=' + w + ',' + h, '--screenshot=' + out, 'file://' + html], { stdio: 'ignore' });
    const img = decode(out);
    fs.rmSync(dir, { recursive: true, force: true });
    if (img.w !== w || img.h !== h) throw new Error('drawn ' + img.w + 'x' + img.h + ', not ' + w + 'x' + h);
    return img.px;
}

const names = Object.keys(DRAWN), W = 520;
const sheet = render(W, H * names.length, names.map((n, i) => `<svg x="0" y="${i * H}" width="${DRAWN[n][0]}" height="${H}">${DRAWN[n][1]}</svg>`).join(''));
let js = '// SPDX-License-Identifier: GPL-3.0-or-later\n// Copyright (C) 2026 Aaqil Razak\n/* Made by tools/draw.js: do not edit. RGBA pixels, deflated, base64. */\n\'use strict\';\n\nmodule.exports = {\n    HEIGHT: ' + H + ',\n    TILES: {\n';
names.forEach((n, i) => {
    const w = DRAWN[n][0], px = Buffer.alloc(w * H * 4);
    for (let y = 0; y < H; y++) sheet.copy(px, y * w * 4, (i * H + y) * W * 4, (i * H + y) * W * 4 + w * 4);
    js += `        ${n}: { w: ${w}, z: '${zlib.deflateSync(px, { level: 9 }).toString('base64')}' },\n`;
});
const tilesFile = path.join(__dirname, '..', 'src', 'tiles.js');
fs.writeFileSync(tilesFile, js + '    },\n};\n');
const { png } = require('../src/pictures.js');
if (process.argv[2]) {
    /* a headless window is at least 500 wide: drawn in the corner of a larger one */
    const big = render(600, 200, `<svg width="140" height="140">${icon()}</svg>`), px = Buffer.alloc(140 * 140 * 4);
    for (let y = 0; y < 140; y++) big.copy(px, y * 560, y * 2400, y * 2400 + 560);
    fs.writeFileSync(process.argv[2], png(140, 140, px));
}
console.log(names.length + ' tiles, src/tiles.js ' + Math.round(fs.statSync(tilesFile).size / 1024) + ' KB');
