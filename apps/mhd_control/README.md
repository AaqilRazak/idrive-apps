# mhd_control

**MHD Control**, an iDrive 7 app for a car tuned with MHD+: the exhaust
flap, the engine map (with your own names) and max cooling on one page.

![A mock-up of the page, the open map list and the names](docs/preview.png)

*(A mock-up drawn on a computer with the app's own pictures, not a photo.)*

## Why another one

The exhaust flap here is **MHD+'s own setting in the engine computer**, the
one its steering-wheel menu changes. Choosing it sends one command; the
engine computer keeps it and works the flap. The app repeats nothing, sends
nothing from the background, and need not be running.

BMW's own flap command (`2F 60FD`), which an app has to repeat to hold,
is not in this app at all. Two apps steering the flap still fight: in Engine
Config, disarm its exhaust flap (or remove it) before using this one.

## The page

| Row | What it does |
|---|---|
| status | what happened, or what is wrong |
| picture | the engine computer with its map, the cooling fan, the exhaust with its flap: as they are now |
| Exhaust flap | Stock, Always open, Always closed |
| Engine map | Map 1 to 4, with your names |
| Max cooling | Off, On. On only with the engine running |
| Settings | a name for each map (the car's keyboard, up to 24 characters), or clear them all |

The page shows what the engine computer reports, not what was pressed: a
refused choice goes back. After a row's name:

- nothing: read just now, or confirmed by the engine computer
- `(last read)`: it is not answering now (the ignition is off)
- `(last set)`: this software cannot be read; it is what was set here last,
  and the steering wheel's menu may have changed it since
- `(unknown)`: not known. Max cooling always starts so: there is no known
  way to read it

While the page shows it reads the flap and the map every 5 s, so a change
made on the steering wheel appears. It stops when the page is left, and
after 10 minutes without a press.

## What it sends

To the engine computer (`0x12`) only, through the head unit's own
diagnostic service. `ALLOWED` in [`src/dme_link.js`](src/dme_link.js) lists
every request byte for byte; nothing else can leave the app.

| | Request | Answer |
|---|---|---|
| Map 1..4 | `2F 01 00..03` | `6F 01 <same>` |
| Flap stock, open, closed | `2F 02 00..02` | `6F 02 <same>` |
| Max cooling off, on | `2F 03 00`, `01` | `6F 03 <same>` |
| Is this MHD? | `2F 04 4D 48 44` | `6F 04 4D 48 44 <version>` |
| Its software | `22 F1 01` | the list; flap and map are read only on `5C64` and `5D55` |
| Read flap, map | `23 24 B00060E5 0001`, `23 24 B00060FD 0001` | `63 <value>` |
| the same where `23` is refused | `2C 03 F3 01`, `2C 02 F3 01 14 B00060E5 01 B00060FD 01`, `22 F3 01` | `62 F3 01 <flap> <map>` |

## Not known yet

Tested against a simulated engine computer and head unit only, **not in a car**.
To look at first:

1. That the flap setting survives switching the ignition off, and a night.
   MHD documents that for the map; for the flap it is expected, not
   confirmed. The page tells: open it after a cold start.
2. The picture's size on the page (the same way of showing one is proven
   only with a square QR code).
3. Max cooling on: the value `01` is by analogy, its capture was damaged.
4. MHD+ itself opens an always-closed flap above a load of its choosing.
5. The check engine light flashes on a map change: that is MHD's signal.

Its lines in the app log start with `MHDC`.

## Files

| | |
|---|---|
| `src/mhd_control.js` | the app: the page, presses, settings, the picture |
| `src/dme_link.js` | the way to the engine computer, and the engine speed |
| `src/mhd_dme.js` | MHD+'s settings: set once, read back |
| `src/settings.js` | the names and what was set last, in the app's data folder |
| `src/speller.js` | the HMI's keyboard |
| `src/pictures.js`, `src/tiles.js` | the picture; the tiles are made by `tools/draw.js` |

```sh
node tools/test_dme.js                      # the control against a simulated engine computer
node tools/test_page.js                     # the whole app against a fake head unit
node tools/make_page.js mhd_control@0.1.0   # after a change of the page
node tools/draw.js                          # after a change of a drawing (needs Chrome)
node tools/build.js                         # the source package
```

## Credits

- MHD+'s commands: a1-mapping's captures, and the addresses and transport in
  cauliflowermossgrape's
  [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT)
- reaching the diagnostic service from a source package: grabandrey's
  [idrive-apps](https://github.com/grabandrey/idrive-apps) (MIT)
- the keyboard: Robert Nisipeanu's
  [mgu-store](https://github.com/robertnisipeanu/mgu-store) (GPL-3.0)
- the app's structure: this repository's Cluster themes and Cast, by Yousaf
  Khan (GPL-3.0-or-later)

Not affiliated with MHD Tuning or BMW. GPL-3.0-or-later.
