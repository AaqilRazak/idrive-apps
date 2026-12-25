// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* Writes the page (application.xml and uiDescription.json) from one list,
 * so the two always agree.  node tools/make_page.js <staged tree> */
'use strict';
const fs = require('fs');
const path = require('path');
const T = process.argv[2];
const NOTICE = '<!-- SPDX-License-Identifier: GPL-3.0-or-later -->\n<!-- Copyright (C) 2026 Aaqil Razak -->\n';
const LABEL = ['label', 'LT_Label_1Row', 0], BUTTON = ['button', 'LT_Button_1Row', 3];
const DROP_DOWN = ['dropDownMenu', 'LT_DropDownMenu_1Row_2Col3070', 3];
/* the buttons under the drawn page (src/mhd_control.js PROXIES): the HMI's focus moves over them */
const proxies = (first, name) => Array.from({ length: 9 }, (_, i) => [first + i, BUTTON, name + i, '']);
/* id, state name, (widget,) parent state, title id and name, [id, kind, name, first text, a drop-down's items] */
const STATES = [
    { id: 1, name: 'ST_OnlineApps_MhdControl', title: [10, 'mhdTitle', 'SID_MHD_TITLE'], list: [
        [20, LABEL, 'mhdStatus', 'Connecting to the engine computer...'],
        [30, DROP_DOWN, 'mhdFlap', 'Exhaust flap', ['Stock', 'Always open', 'Always closed']],
        [31, DROP_DOWN, 'mhdMap', 'Engine map', ['Map 1', 'Map 2', 'Map 3', 'Map 4']],
        [32, DROP_DOWN, 'mhdCooling', 'Max cooling', ['Off', 'On']],
        [33, BUTTON, 'mhdSettings', 'Settings: name your maps'],
    ] },
    /* over the page (ParentState 1): BACK returns to it */
    { id: 2, name: 'ST_OnlineApps_MhdControlSettings', parent: 1, title: [50, 'mhdSettingsTitle', 'SID_MHD_SETTINGS'], list: [
        [51, LABEL, 'mhdSettingsNote', 'Press a map to give it a name.'],
        [52, BUTTON, 'mhdName1', 'Map 1'],
        [53, BUTTON, 'mhdName2', 'Map 2'],
        [54, BUTTON, 'mhdName3', 'Map 3'],
        [55, BUTTON, 'mhdName4', 'Map 4'],
        [56, BUTTON, 'mhdNamesReset', 'Clear all names'],
    ] },
    /* the drawn page: inside a page of the renderer's template, or on a layer over an ordinary one */
    { id: 3, name: 'ST_OnlineApps_MhdControlEmbed', widget: 'LT_State_A4A_WelcomeApp', title: [60, 'mhdEmbedTitle', 'SID_MHD_TITLE'], list: proxies(61, 'mhdEmbed') },
    { id: 4, name: 'ST_OnlineApps_MhdControlLayer', title: [80, 'mhdLayerTitle', 'SID_MHD_TITLE'], list: proxies(81, 'mhdLayer') },
];
const prop = (id, value, pad) => `${pad}<property id="${id}" value="${value}"/>\n`;
let xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + NOTICE + '<application>\n';
const containers = {};
STATES.forEach((s) => {
    const p = ' '.repeat(16), visible = { Visible: { value: 1, type: 'UInt' } };
    xml += `    <container id="${s.id}" type="state" widget="${s.widget || 'LT_State_Wide'}">\n` + (s.parent ? prop(9, s.parent, ' '.repeat(8)) : '') +
        `        <layoutGroup id="${99 + s.id}" name="Titlebar">\n            <component id="${s.title[0]}" type="title">\n${prop(2, 1, p)}            </component>\n        </layoutGroup>\n` +
        `        <layoutGroup id="${199 + s.id}" name="List">\n${prop(3, 1, ' '.repeat(12))}`;
    const components = {};
    components[s.title[0]] = { type: 'title', name: s.title[1], properties: visible, rows: [{ Text: { value: s.title[2], type: 'StringId' } }] };
    s.list.forEach(([id, kind, name, text, items]) => {
        xml += `            <component id="${id}" type="${kind[0]}" widget="${kind[1]}">\n${prop(2, 1, p)}${prop(3, kind[2], p)}            </component>\n`;
        const c = { type: kind[0], name: name, properties: Object.assign({}, visible, { Focusable: { value: kind[2], type: 'UInt' } }) };
        if (items) {
            c.cells = { HeaderText: { value: text, type: 'Text' }, SelectedItem: { value: 0, type: 'UInt' } };
            c.rows = items.map((t) => ({ ItemText: { value: t, type: 'Text' } }));
        } else {
            c.rows = [{ Text: { value: text, type: 'Text' } }];
        }
        components[id] = c;
    });
    xml += '        </layoutGroup>\n    </container>\n';
    containers[s.id] = { type: 'state', name: s.name, components: components };
});
const dir = path.join(T, 'rhmiData', 'uiDescriptions', 'ID7');
fs.writeFileSync(path.join(dir, 'application.xml'), xml + '</application>\n');
fs.writeFileSync(path.join(dir, 'uiDescription.json'), JSON.stringify({ schemaVersion: '1.3.0', containers: containers }, null, 2) + '\n');
console.log('page: ' + STATES.map((s) => s.list.length).join(' + ') + ' rows');
