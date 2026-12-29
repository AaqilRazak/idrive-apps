#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* A stand-in for cast-turncard (turncard/main.cpp) off the car, speaking its
 * stdout protocol (src/turncard.js). FAKE_TC picks what it does:
 *   ok       ready, guiding by CarPlay in Map view, then a card (split over
 *            several writes) a moment later; stays until stdin closes
 *   error    "error libvsomeip3.so.3 not loaded", exit 2
 *   assisted ready, guiding, the cluster's view Assisted Driving View
 *   quiet    ready, guiding, never a card
 *   garbled  ready, then a line that is not the protocol
 * FAKE_TC_LOG, if set, gets one line per start ("start <args>"). */
'use strict';
const fs = require('fs');
const mode = process.env.FAKE_TC || 'ok';
if (process.env.FAKE_TC_LOG) fs.appendFileSync(process.env.FAKE_TC_LOG, 'start ' + process.argv.slice(2).join(' ') + '\n');
const out = (s) => process.stdout.write(s);
if (mode === 'error') {
    out('error libvsomeip3.so.3 not loaded\n');
    process.exit(2);
}
out('ready\n');
const view = mode === 'assisted' ? 3 : 2;
out('state 1 1 ' + view + ' 0 0 - 1 1 5 - 0 7 0\n');
if (mode === 'garbled') out('this is not the protocol\n');
if (mode === 'ok') {
    setTimeout(() => {
        const w = 360, h = 34, px = Buffer.alloc(w * h * 4, 200);
        out('card 1 ' + w + ' ' + h + '\n');
        out(px.slice(0, 1000));
        setTimeout(() => out(px.slice(1000)), 50);
    }, 300);
}
setInterval(() => out('state 1 1 ' + view + ' 0 0 - 1 1 5 - 0 7 0\n'), 5000);
process.stdin.on('data', () => {});
process.stdin.on('end', () => process.exit(0));
