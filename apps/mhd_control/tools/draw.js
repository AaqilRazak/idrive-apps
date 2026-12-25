// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* Makes src/art.js (the 3D pictures and the fonts' glyph atlases, from
 * tools/art/scene.html) and the tile's icon, with a Chrome on this computer.
 * Run it only to change a drawing: its output is committed, the build does
 * not need it.
 *
 *   mkdir <dev> && cd <dev> && npm i three@0.170.0, and into it the four
 *   BarlowSemiCondensed-{Medium,SemiBold,Bold,BoldItalic}.ttf of
 *   github.com/google/fonts (ofl/barlowsemicondensed)
 *   node tools/draw.js <dev> [<icon.png>]        (CHROME=<path> for another Chrome) */
'use strict';
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFile } = require('child_process');
const { decode } = require('../src/png.js');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEV = path.resolve(process.argv[2]), ART = path.join(__dirname, 'art');

/* the icon, white on nothing, 140 x 140: a chip with two sliders */
function icon() {
    let pins = '';
    for (const p of [46, 70, 94]) pins += `<path d="M${p} 12 V28 M${p} 112 V128 M12 ${p} H28 M112 ${p} H128" stroke="#fff" stroke-width="7" stroke-linecap="round"/>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140">${pins}<rect x="28" y="28" width="84" height="84" rx="12" fill="none" stroke="#fff" stroke-width="7"/>` +
        '<path d="M46 56 H94 M46 84 H94" stroke="#fff" stroke-width="6" stroke-linecap="round"/><circle cx="80" cy="56" r="10" fill="#fff"/><circle cx="58" cy="84" r="10" fill="#fff"/></svg>';
}
const iconPage = `<pre id="out"></pre><script>const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=c.height=140;c.getContext('2d').drawImage(i,0,0);` +
    `document.getElementById('out').textContent='BEGIN'+JSON.stringify(c.toDataURL('image/png'))+'END';};i.src='data:image/svg+xml;base64,${Buffer.from(icon()).toString('base64')}';</script>`;

const png = (url) => Buffer.from(url.split(',')[1], 'base64');
const server = http.createServer((q, r) => {
    const u = path.posix.normalize(q.url.split('?')[0]);
    if (u === '/icon.html') { r.setHeader('content-type', 'text/html'); r.end(iconPage); return; }
    const f = u.startsWith('/three/') ? path.join(DEV, 'node_modules', u) : u.startsWith('/font/') ? path.join(DEV, u.slice(6)) : path.join(ART, u);
    fs.readFile(f, (e, b) => {
        if (e) { r.statusCode = 404; r.end(); return; }
        r.setHeader('content-type', f.endsWith('.js') ? 'text/javascript' : f.endsWith('.html') ? 'text/html' : 'application/octet-stream');
        r.end(b);
    });
});
function page(name) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'draw-'));
    return new Promise((resolve, reject) => execFile(CHROME, ['--headless=new', '--user-data-dir=' + profile, '--virtual-time-budget=20000', '--dump-dom',
        `http://127.0.0.1:${server.address().port}/${name}`], { maxBuffer: 1 << 28, timeout: 60000 }, (err, out) => {
        fs.rmSync(profile, { recursive: true, force: true });
        const m = /<pre id="out">BEGIN([^]*?)END<\/pre>/.exec(out || '');
        if (m) resolve(JSON.parse(m[1])); else reject(err || new Error(name + ' drew nothing'));
    }));
}

server.listen(0, '127.0.0.1', async () => {
    try {
        const o = await page('scene.html');
        let js = '// SPDX-License-Identifier: GPL-3.0-or-later AND OFL-1.1\n// Copyright (C) 2026 Aaqil Razak; the fonts: Copyright 2017 The Barlow Project Authors\n' +
            '// (https://github.com/jpt/barlow), SIL Open Font License 1.1 (OFL.txt in the package).\n' +
            '/* Made by tools/draw.js: do not edit. Pictures: PNG files. Fonts: the glyphs of ASCII 32..126 as [x, y, w, left, advance] in\n * an alpha atlas (deflated). */\n\'use strict\';\n\nmodule.exports = {\n' +
            `    W: ${o.w},\n    H: ${o.h},\n    FONTS: {\n`;
        Object.keys(o.fonts).forEach((name) => {
            const f = o.fonts[name], img = decode(png(f.atlas)), alpha = Buffer.alloc(img.w * img.h);
            for (let i = 0; i < alpha.length; i++) alpha[i] = img.data[i * 4 + 3];
            js += `        ${name}: { size: ${f.size}, h: ${f.h}, asc: ${f.asc}, cap: ${f.cap}, atlasW: ${img.w}, atlasH: ${img.h},\n            glyphs: ${JSON.stringify(f.glyphs)},\n` +
                `            z: '${zlib.deflateSync(alpha, { level: 9 }).toString('base64')}' },\n`;
        });
        js += '    },\n    PICTURES: {\n' + Object.keys(o.pictures).map((k) => `        ${k}: '${png(o.pictures[k]).toString('base64')}',\n`).join('') + '    },\n};\n';
        const file = path.join(__dirname, '..', 'src', 'art.js');
        fs.writeFileSync(file, js);
        if (process.argv[3]) fs.writeFileSync(process.argv[3], png(await page('icon.html')));
        console.log(`src/art.js ${Math.round(fs.statSync(file).size / 1024)} KB`);
    } catch (e) { console.error(e); process.exitCode = 1; }
    server.close();
});
