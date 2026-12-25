// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Yousaf Khan
/* Writes the page (application.xml and uiDescription.json) from one list,
 * so the two always agree.  node tools/make_page.js <staged tree> */
'use strict';
const fs = require('fs');
const path = require('path');
const T = process.argv[2];
/* [id, type, widget, name, focusable, first text] */
const C = [
    [20, 'label', 'LT_Label_1Row', 'castStatus', 0, 'Connecting...'],
    [46, 'button', 'LT_Button_1Row', 'castTouch', 3, 'Touch screen'],
    [21,'label', 'LT_Label_1Graphic_Scalable', 'castQr', 0, null],
    [22, 'label', 'LT_Label_1Row', 'castLink', 0, ''],
    [23, 'label', 'LT_Label_1Row', 'castHint', 0, 'Scan with the phone whose hotspot the car is on'],
    [35, 'button', 'LT_Button_1Row', 'castEnable', 3, 'Cast to cluster: on'],
    [30, 'button', 'LT_Button_1Row', 'castStop', 3, 'Stop'],
    [38, 'button', 'LT_Button_1Row', 'castCarplayOn', 3, 'CarPlay second screen: off'],
    [39, 'button', 'LT_Button_1Row', 'castCarplayDirections', 3, 'CarPlay directions card: on'],
    [43, 'button', 'LT_Button_1Row', 'castCarplayEta', 3, 'CarPlay time / distance card: on'],
    [44, 'button', 'LT_Button_1Row', 'castCarplayZoomIn', 3, 'CarPlay map: zoom in'],
    [45, 'button', 'LT_Button_1Row', 'castCarplayZoomOut', 3, 'CarPlay map: zoom out'],
    [41, 'button', 'LT_Button_1Row', 'castCarplayCentre', 3, 'CarPlay: centre the map: on'],
    [42, 'button', 'LT_Button_1Row', 'castCarplayHudAlt', 3, 'CarPlay HUD alternate mode: off'],
    [47, 'button', 'LT_Button_1Row', 'castShowBadge', 3, "Show the car's badge: off"],
    [48, 'button', 'LT_Button_1Row', 'castPerfMode', 3, 'Experimental performance mode: off'],
    [52, 'button', 'LT_Button_1Row', 'castCardStyle', 3, "Directions card: the app's own"],
    [53, 'button', 'LT_Button_1Row', 'castDarkMap', 3, 'Dark cluster map: with the car'],
    [36, 'button', 'LT_Button_1Row', 'castCarplayMap', 3, 'CarPlay map on the cluster'],
    [37, 'button', 'LT_Button_1Row', 'castCarplayHud', 3, 'CarPlay map on the HUD'],
    [31, 'button', 'LT_Button_1Row', 'castMap', 3, 'Play last on the cluster map'],
    [32, 'button', 'LT_Button_1Row', 'castHud', 3, 'Play last on the HUD'],
    [33, 'button', 'LT_Button_1Row', 'castConsole', 3, 'Play last on this screen'],
    [34, 'button', 'LT_Button_1Row', 'castQrToggle', 3, 'QR code on the cluster: off'],
    [40, 'label', 'LT_Label_1Row', 'castInfo', 0, ''],
];
const dir = path.join(T, 'rhmiData', 'uiDescriptions', 'ID7');
let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<!-- SPDX-License-Identifier: GPL-3.0-or-later -->\n<!-- Copyright (C) 2026 Yousaf Khan -->\n<application>\n' +
    '    <container id="1" type="state" widget="LT_State_Wide">\n        <layoutGroup id="100" name="Titlebar">\n' +
    '            <component id="10" type="title">\n                <property id="2" value="1"/>\n            </component>\n        </layoutGroup>\n' +
    '        <layoutGroup id="200" name="List">\n            <property id="3" value="1"/>\n';
C.forEach(([id, type, widget, , focus]) => {
    xml += `            <component id="${id}" type="${type}" widget="${widget}">\n                <property id="2" value="1"/>\n                <property id="3" value="${focus}"/>\n            </component>\n`;
});
/* The screen state (2, ParentState 1): opened while the tool's touch screen
 * covers the app area: the app opens it on entry. Nothing focusable or
 * touchable on it, because the HMI still gets every touch on the touch
 * screen and would press whatever lies under it. BACK (the arrow outside
 * the touch screen) returns to the main page. */
xml += '        </layoutGroup>\n    </container>\n' +
    '    <container id="2" type="state" widget="LT_State_Wide">\n        <property id="9" value="1"/>\n' +
    '        <layoutGroup id="101" name="Titlebar">\n' +
    '            <component id="50" type="title">\n                <property id="2" value="1"/>\n            </component>\n        </layoutGroup>\n' +
    '        <layoutGroup id="201" name="List">\n            <property id="3" value="1"/>\n' +
    '            <component id="51" type="label" widget="LT_Label_1Row">\n                <property id="2" value="1"/>\n                <property id="3" value="0"/>\n            </component>\n' +
    '        </layoutGroup>\n    </container>\n</application>\n';
fs.writeFileSync(path.join(dir, 'application.xml'), xml);
const vis = { Visible: { value: 1, type: 'UInt' } };
const comps = { 10: { type: 'title', name: 'castTitle', properties: vis, rows: [{ Text: { value: 'SID_CAST_TITLE', type: 'StringId' } }] } };
C.forEach(([id, type, , name, focus, text]) => {
    comps[id] = { type: type, name: name, properties: Object.assign({}, vis, { Focusable: { value: focus, type: 'UInt' } }),
        rows: [text === null ? {} : { Text: { value: text, type: 'Text' } }] };
});
fs.writeFileSync(path.join(dir, 'uiDescription.json'),
    JSON.stringify({ schemaVersion: '1.3.0', containers: {
        1: { type: 'state', name: 'ST_OnlineApps_VizualyseCast', components: comps },
        2: { type: 'state', name: 'ST_OnlineApps_VizualyseCastScreen', components: {
            50: { type: 'title', name: 'castScreenTitle', properties: vis, rows: [{ Text: { value: 'SID_CAST_TITLE', type: 'StringId' } }] },
            51: { type: 'label', name: 'castScreenNote', properties: Object.assign({}, vis, { Focusable: { value: 0, type: 'UInt' } }),
                rows: [{ Text: { value: 'The touch screen is up. List (top right) or Back shows the list.', type: 'Text' } }] },
        } },
    } }, null, 2) + '\n');
console.log('page: ' + C.length + ' rows');
