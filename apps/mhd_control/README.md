# mhd_control

**MHD Control**, an iDrive 7 app for a car tuned with MHD+: the exhaust
flap, the engine map (with your own names) and max cooling on one page.

![The four pages: map, exhaust flap, max cooling, map names](docs/preview.png)

*(Drawn by the real renderer on a computer, not a photo of the car.)*

## Why another one

The exhaust flap here is **MHD+'s own setting in the engine computer**, the
one its steering-wheel menu changes. Choosing it sends one command; the
engine computer keeps it and works the flap. The app repeats nothing, sends
nothing from the background, and need not be running.

BMW's own flap command (`2F 60FD`), which an app has to repeat to hold,
is not in this app at all. Two apps steering the flap still fight: in Engine
Config, disarm its exhaust flap (or remove it) before using this one.

## The page

Sections on the left, the chosen one's picture and state in the middle, its
choices on the right.

| Section | What it does |
|---|---|
| Map | engine map 1 to 4, by your names |
| Exhaust flap | Stock, Always open, Always closed |
| Max cooling | Off, On. On only with the engine running |
| Configure | a name for each map (the car's keyboard, up to 24 characters), or clear them all |

A named map goes by its name alone (`STOCK`, not `MAP 1`); its slot number
stays beside it. Touch works everywhere. With the controller: turn to move
the white frame, push to choose, tilt right and left between the columns.

It shows what the engine computer reports, not what was pressed: a refused
choice goes back. The grey line says where the setting comes from:

- `read from the engine computer`: just now
- `as last read, no answer now`: the ignition is off
- `taken by the engine computer`: it confirmed the command
- `as last set here`: this software cannot be read, and the steering
  wheel's menu may have changed it since
- max cooling cannot be read back at all: it shows what you set here, and
  `NOT SET` each time the app starts

While the page shows it reads the flap and the map every 5 s, so a change
made on the steering wheel appears. It stops when the page is left, and
after 10 minutes without a choice.

The page is drawn by [mgu-render](https://github.com/robertnisipeanu/mgu-store/tree/main/native/mgu-render),
the renderer the Store uses; the Store installs it with the app. Until it
answers, or should it stop, the app shows a plain list with the same
choices.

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

What others saw in a car: the map switch works on MHD (cauliflowermossgrape's
and IterioDev's own cars), and the flap command works and holds while driving on
a G80 ([IterioDev/car-apps issue 3](https://github.com/IterioDev/car-apps/issues/3)).

This app itself is tested against a simulated engine computer, head unit and
renderer only, **not in a car**. To look at first:

1. That the flap setting survives switching the ignition off, and a night.
   MHD documents that for the map; for the flap it is expected, not
   confirmed. The page tells: open it after a cold start.
2. The drawn page: touch and the controller.
3. Max cooling on: the value `01` is by analogy, its capture was damaged.
4. MHD+ itself opens an always-closed flap above a load of its choosing.
5. The check engine light flashes on a map change: that is MHD's signal.

Its lines in the app log start with `MHDC`.

## Files

| | |
|---|---|
| `src/mhd_control.js` | the app: its pages, presses, names |
| `src/screen.js` | the drawn page on the screen: the renderer, touch, the controller |
| `src/ui.js` | the drawn page's layout |
| `src/art.js`, `src/png.js` | its pictures and fonts, made by `tools/draw.js` from `tools/art/scene.html` |
| `src/mgu_render_client.js` | mgu-render's client, a copy |
| `src/dme_link.js` | the way to the engine computer, and the engine speed |
| `src/mhd_dme.js` | MHD+'s settings: set once, read back |
| `src/settings.js` | the names and what was set last, in the app's data folder |
| `src/speller.js` | the HMI's keyboard |

```sh
node tools/test_dme.js                      # the control against a simulated engine computer
node tools/test_page.js                     # the package, and the app without the renderer
node tools/test_screen.js                   # the drawn page: touch, the controller, the renderer going and coming
node tools/make_page.js mhd_control@0.2.0   # after a change of the page
node tools/draw.js <dev>                    # after a change of a drawing (needs Chrome, three.js, the font)
node tools/build.js                         # the source package
```

## Credits

- MHD+'s commands: a1-mapping's captures, and the addresses and transport in
  cauliflowermossgrape's
  [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT)
- reaching the diagnostic service from a source package: grabandrey's
  [idrive-apps](https://github.com/grabandrey/idrive-apps) (MIT)
- the keyboard, the renderer's client and how a drawn page takes touch and the
  controller: Robert Nisipeanu's
  [mgu-store](https://github.com/robertnisipeanu/mgu-store) (GPL-3.0)
- the pause between tries on a busy diagnostic link:
  [Paget96-Garage](https://github.com/Paget96/Paget96-Garage)'s finding
- the font: Barlow Semi Condensed, by The Barlow Project Authors (SIL OFL 1.1)
- the app's structure: this repository's Cluster themes and Cast, by Yousaf
  Khan (GPL-3.0-or-later)

Not affiliated with MHD Tuning or BMW. GPL-3.0-or-later.
