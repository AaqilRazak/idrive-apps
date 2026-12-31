# vizualyse-cast

A tech demo for the iDrive 7 head unit: play a stream URL from your phone on
the instrument cluster or the HUD, with its sound through the speakers.

1. The head unit is on your phone's hotspot (mgu-uplink).
2. Open **Cast** (the iDrive app, apps/vizualyse_cast) and scan its QR code
   with the phone. The cluster can show the QR code while idle too (off by
   default: with navigation up the cluster's direction list covers it).
3. On the page, either a **Stream URL** (a file, HLS `.m3u8`, `rtsp://`,
   `rtmp://`) to **Cluster map**, **HUD**, **Media console** or **Audio only**,
   with sound on or off and the volume; or the **CarPlay second screen** to
   the cluster map or the HUD. Then **Play**.

**Cast to cluster: on / off** on the iDrive page turns the whole service off
(nothing plays, no QR code, the phone page closed) and is kept across restarts.

## The map inside a cluster theme

Since 0.5.0 a theme can have the CarPlay map in a place of its own (cluster-render's "Hosting from layers", its
PROTOCOL.md): the theme asks for the `map` target with `host`, cluster-render tells every client, and Cast draws
its map there, under the theme, cut to the part the theme wants (`src/hosted.js`), instead of on the cluster's own
map. When the theme gives the place back the map is on the cluster map again. *Maps on cluster* is not needed.
Cast's compact turn card stays away while a theme hosts the map. The phone's own card begins at y 44 of the map
(before: 20), so a theme has room above it; the phone takes that over at its next connection.

Since 0.5.1 that map leaves room for the theme's own pointers. Both go to the display over one connection, one
behind the other; a scrolling map was written at up to 5.5 MB a second, more than that connection was measured to
carry on a G22 (4.2), so a rev needle waited behind a queue of pictures. In a theme the map now goes in
cluster-render's packed form alone, at no more than 3 MB a second (`Flow` in `src/hosted.js`): all pictures of a map
that moves little, 19 a second of a 640x480 one that scrolls as a whole. A theme whose revs race says so in its
place's `layout`, `<any name>/race`: the map then has a picture every 400 ms until the word is taken back. The map
on its own slot is as before. ffmpeg runs at `nice` 5, behind what draws the cluster.

Since 0.5.2 a theme's place can be higher than the part of the map that goes there: the owner in its `layout` ends in
`-grow<N>` (`<any name>-grow46/map`), N px of the panel above the picture and the rest below. Cast draws the
picture's first and last rows on there, softer and darker with the distance, in the picture it sends. cluster-render
can draw such edges itself (`edge_top`, ...), but since its 0.11.12 with a shader so large that it reset a G20's
cluster. A place without that word is as before.

## The touch screen

Since 0.4.0 the iDrive app opens on this tool's **touch screen**, built
from the platform's touch kit (`tool/touch_ui`, shared by every app's
touch screen), in mgu-render's app area (1790x638 at +108+82: the HMI's
title bar and back strip stay the HMI's). The app opens its empty screen
state, then `{"cmd":"touch","on":true}`; BACK, HOME, another app or a
pop-up make it send `on: false`. The **List** button (top right) hides it
and sends the app `{"ev":"list"}`: the app goes back to its iDrive list,
which keeps every control.

- **Only where mgu-render is installed**: the tool doesn't require it (this
  screen's output is optional); `touchAvailable` in the status says whether
  its client is on the unit, and without it the app stays on its list.
- **Parked or driving** (since 0.4.1): the app sends the car's speed once a
  second (`{"cmd":"speed","kmh":N}`), shown on the Info tab; the touch
  screen stays while driving (the map's settings on the move, as the car's
  own controls). The list does it all too.
- **A stream on this screen** (the media console output) uses mgu-render
  under the same client name: the touch screen hides first, and comes back
  when that stream ends if the app still wants it (`touchWanted`).
- **The screen** (`src/touch_view.js`, pure): three tabs in the kit's frame.
  *Cast*: the phone page's QR code (drawn by the kit's `qr` widget from the
  platform's `common/qrcode`, made once per link) and link; the stream's
  card (what plays, where, for how long) with **Stop**; **Play the last
  stream again on** Cluster map / HUD / This screen; **Cast to cluster** and
  **QR code on the cluster**. *CarPlay*: a live preview of the CarPlay map
  (below), **Map on Cluster / Map on HUD**, zoom − / +, and the five
  switches (second screen, directions card, time and distance card, centre
  the map, HUD alternate mode). *Info*: the uplink, the phone page, the
  cluster renderer, hook111, the last stream, the speed (mph). The status
  line says what plays and the hotspot's address. Every action is the same
  command the iDrive list sends.
- **Its model comes from memory**: the last status, made once a second (the
  socket's broadcast or the touch screen's tick) and after every action; a
  frame never reads a file.
- **The CarPlay preview**: while the CarPlay map plays, its ffmpeg has a
  second, small output (`carplay_screen.previewArgs`): 760x370 RGBA, 4
  pictures a second, on fd 4, the rate cut before scaling, the phone's
  picture fitted (black either side). The tool reads fd 4 all the time
  (a full pipe would hold the cluster's output back too) and keeps the
  pictures only while the touch screen shows its CarPlay tab, into two
  buffers made once; a picture redraws the preview's rectangle alone (Node 8
  on one desktop core: ~3 ms). Off the car the cluster's output is the same
  with and without it (`test/carplay_test.js`). It is only added where the
  touch screen can show it (mgu-render installed); `CAST_CARPLAY_PREVIEW=0`
  in the service's environment leaves the CarPlay ffmpeg as before 0.4.0.
  "Not playing" (and why) when there is no picture.
- **Touch** (`touch_reader.py`, mgu-python, from the kit): read passively,
  never claimed; targets are 64 px or more (`test/touch_test.js` lints every
  tab in every state).

## The CarPlay second screen

CarPlay's own instrument-cluster view (Google Maps' or Apple Maps' cluster
map), which the phone draws next to the main CarPlay screen. On this head
unit's 2020 `carplay` it needs **hook111** ([`native/hook111`](../hook111), from the Store) armed
for the current start, in mode `alt`. The hook hands the stream out as H.264
to a consumer on `127.0.0.1:6111`; the tool's ffmpeg is that consumer
(`carplay_screen.js`). It listens, the hook connects and asks the phone for a
keyframe, and the picture follows in about 0.2 s. If the connection ends,
ffmpeg listens again.

| Output | The phone draws | Sent to cluster-render |
|---|---|---|
| Cluster map | 984x480, placed at x 52-1036 of the 1088x480 `map` target (calibrated on the car: the cluster's soft vignette hides the outer ~130 px each side; the map reaches 60 px into it for a wider picture). Safe area 340x411 at 322,44 when centring (room above it for the mark of a theme that hosts the map; before 0.5.0 340x435 at 322,20) | as drawn, 984x480 at up to 20 fps (cluster-render's governor keeps the link within its cap) |
| HUD | by default the cluster map's picture (984x480, its safe area); in the HUD's alternate mode 1056x384, the band's own shape, no safe area | 528x192 at 15 fps, fitted (black either side by default), in the band (17-83 % of the width, 25-65 % of the height) |

**The switch** (the iDrive page and the phone page, "CarPlay second screen:
on / off") sets hook111's mode: `alt` (on) or `off`. The tool runs as root, so
it does what the app can't: it saves `HOOK111_MODE=` in
`/var/opt/hook111/config` (its other lines kept) for later starts, and when
the hook is armed this start, sets it now with hook111's own
`hook111-arm.sh mode`; the phone sees it at its next connection. Not armed, or
fallen back to off this start: it applies from the next start, and the pages
say so. Off also stops a second screen that's playing. `full` isn't offered:
`viewAreas` without its records made the phone refuse every session (centring,
below, sends both).

The tool writes the wanted size to `/run/hook111/display`; the phone gets it
at its next connection, and until then the stream is scaled to fit. The page
and the iDrive page show whether hook111 is ready, and why not.

**The cluster cards** ("CarPlay directions card" / "CarPlay time / distance
card" on the iDrive page, two checkboxes on the phone page; both on by
default): the tool writes the scene for them to `/run/hook111/url`
(`carplay_screen.sceneUrl`), and hook111 0.1.5 sends it to the phone as
`showUI` while the stream runs: at once, no reconnect. Found on the car
(2026-11-04, Google Maps): `?showETA=yes` both cards, `?showETA=no`
directions only, `?showETA=yes&maneuverLayout=topAligned` the time /
distance card only on the centred area (on a wide area that shows both, so
there `/map?showETA=yes`: the card bottom right), `/map` neither. The
options only apply through `showUI`, not `/info`'s `initialURL`; the view
/info names (`/run/hook111/view`) follows the directions card. The commands
are `{"cmd":"carplayCards","directions":…,"eta":…}` and
`POST /api/carplay-cards`. hook111 0.1.6 sends the scene again 1, 4 and 10 s
after each new stream or change (0.1.5's single send, with the stream's first
frame, often didn't take: issue #1), and says when the phone answered
(`ui_acked`); the cards stay "pending" until then.

**Day / night** (hook111 0.1.6): the cluster map follows the car's own
day / night (its light sensor, which already switches the main screen in a
tunnel). Nothing to set in the tool; `/api/status` shows it as
`carplay.night` (`now`, what the `car` last said, whether the phone
`acked`). For a test on the car, `echo night > /run/hook111/night` (or
`day`) forces it until the file is removed.

**Zoom** ("CarPlay map: zoom in / out", "−" / "+" on the phone page): a
request in `/run/hook111/zoom` that hook111 sends as `changeMapZoomLevel`.
`{"cmd":"carplayZoom","dir":"in"|"out"}`, `POST /api/carplay-zoom`.

**Centring** ("CarPlay: centre the map" on the iDrive page, "Centre the map"
on the phone page; on by default): the tool writes the target's safe area to
`/run/hook111/safearea` (`x,y,w,h`; the map's 340x411 at y 44, centred across
its width; the HUD uses the map's) with the size when it plays, and the view
area to `/run/hook111/viewarea`: 0 centred, 1 Maps' own layout. hook111 0.1.5
offers both view areas and switches between them at once (`updateViewArea`).
On the car the directions card follows the area's top edge and the time /
distance card its bottom; 0.5.0 has 340x411 at y 44; before, 340x435 at y 20. 0.4.4-0.4.5 moved the top to y 72, under the model badge; 0.4.6 is back at y 20: with the app's own card at the very top more of the map shows (the card is the same size wherever it sits), and the compact turn card has the bottom. hook111 (0.1.4) puts it into `/info` as `viewAreas` and
answers `viewAreas` at SETUP; the phone centres its view on it from its next
connection. On the car (2026-11-04, Google Maps): the car centred, the
directions card above it. Without a safe area Google Maps puts the car low
and a quarter across, the card top right. The commands are
`{"cmd":"carplayCentre","on":…}` and `POST /api/carplay-centre`.

**The HUD's alternate mode** ("CarPlay HUD alternate mode" / "HUD alternate
mode"; off by default): with it, the CarPlay picture on the HUD is the wide
1056x384 that fills the HUD's band, not centred, with the time / distance
card only (bottom right); without, the HUD shows the
cluster's centred picture, fitted into the band. Written at once while the
picture is on the HUD (the phone takes it when it reconnects). The commands
are `{"cmd":"carplayHudAlt","on":…}` and `POST /api/carplay-hud-alt`.

**The car's badge** ("Show the car's badge" on the touch screen's Cast tab
and the phone page's Cluster card; off by default, since 0.4.2). The model
badge (M340i, eDrive, ...) is not in the map's slot but in a small one over
it, 0x105 (0x103 on some cars), where BMW's HMI also maps its CarPlay turn
box (content 0x1000310) for a route. cluster-render's guide hold covers that
slot with an empty scene, so the map shows there, while the box is mapped in
it, shown or parked; where the HMI keeps the box mapped (parked) without a
route, the badge is covered all the time. With the option on, Cast decides:

- **No route:** Cast's layers send `guide_hold: 0`; the badge shows.
- **A route** (the turn box *visible* in the slot, map status 1 or 2): the
  hold is let work; the CarPlay map, with its directions card, has the slot.
  Neither the badge nor BMW's box shows. BMW's box can show for a moment at
  the route's start (up to ~2 s polling, then cluster-render's take-over).
- **The route over:** no turn box mapped in either slot for 5 s: the badge
  again. While held the box is parked behind the map whatever the route
  does, so a car whose HMI keeps the box mapped after a route keeps the map
  there until CarPlay disconnects (the readout below says so).
- **No report** of either slot from cluster-render: held, as before.

Off: as before 0.4.2 (cluster-render decides). Cast asks cluster-render for
its status every 2 s while it's on (every 10 s otherwise) and shows the
badge slot's rows, the guide hold and its decision on the phone page and
the Info tab (`/api/status` `badge`); each change is logged ("badge: ...").
`{"cmd":"showBadge","on":…}`, `POST /api/show-badge`. The route signal is
the slot table because it is the one Cast can read safely here: hook111
sees the phone's iAP2 route guidance (`iAPSendMessage`), but reading it
needs three more of Cinemo's functions, whose addresses need the unit's
library; the car's own `CarPlayManager.projectedGuidanceActive` (the iDrive
app) is not confirmed in this firmware's catalog, and a field it lacks makes
BMW's installer refuse the whole app.

**Experimental performance mode** (the touch screen's Cast tab and the phone
page's Cluster card; off by default, since 0.4.2): the CarPlay picture
(not a stream URL), as close to the car's own as the link allows, and kept
up by itself. Every part was checked for the car's safety first, then that
nothing is lost, then what it gains:

| Change | Safety | Nothing lost | Gain |
|---|---|---|---|
| No ffmpeg `fps` filter; every decoded frame once (`-fps_mode passthrough`), the layer at 30 on the map (15 on the HUD as before) | cluster-render writes only the newest frame at the layer's rate and its governor keeps the cluster link within its cap whatever comes in | the same picture; `test/carplay_test.js` checks every frame | raw H.264 has no timestamps: ffmpeg numbered frames at 25 a second and `fps` dropped a third of a 30 fps stream unevenly (and duplicated a slower one), a frame late. Now the newest real frame, evenly |
| Each picture's end marked on its way into ffmpeg (`src/feed.js`), the raw writer on one thread (0.4.8) | a picture cut by a wrong mark is noticed: the connection starts again with a keyframe, and the wait before a mark doubles (4 to 32 ms, then none) | byte for byte the same pictures (`test/feed_test.js`) | two pictures' delay less, and their spacing as the phone sent it |
| ffmpeg makes the renderer's atlas (extractplanes, hstack, vstack) | ffmpeg filters only | byte for byte the tool's own `atlas()` (tested, map and HUD) | no row copies or per-frame allocation in the tool (Node 8 on the head unit) |
| cluster-render's `always_packed` (where its hello offers it) | upstream's own option (waze-on-cluster); a service without it ignores it | a little softer picture while it moves | about a third of the bytes per change: more frames fit the cap |
| The CarPlay output you picked starts again by itself once hook111 is ready (car start, tool restart) | only the CarPlay picture, only what you picked last; not while another tool asks for the cluster | a Stop, a stream URL or the second screen off forgets it | no tap after a start |
| At most 3 s between listener runs while the phone streams (not up to 30) | only while hook111 says the phone streams | the same doubling otherwise | the picture back in seconds |
| ffmpeg started again when the phone's frames reach hook111 and none reach the tool for 5 s | at most once in 20 s | — | a stuck decoder recovers by itself |
| The cluster map made again (as a Cluster tap does) after 20 s parked behind the stock map, or waiting while it holds the slot | at most once a minute and 3 times before the map shows again; never for a slot lock (a warning, a door), a refusal, the map giving way (a pop-up, BMW's assisted driving view: cluster-render 0.9 yields `map` to them), or the HUD (which gives way to calls) | — | no tap when the car's own map took the slot back |
| cluster-render's `fresh_ms` (100 ms, since 0.4.3) | the service's own option (0.9); an older one ignores it | — | back from a pop-up, the assisted driving view or a lock, the map shows a new frame first, not the one from before |

Turning it on or off restarts a playing CarPlay picture with it. The phone
page and the Info tab say what it last did (`/api/status` `perf`).
`{"cmd":"perfMode","on":…}`, `POST /api/perf-mode`. Not yet on a car: the
head unit's CPU at 30 frames a second is the thing to watch (`top`: ffmpeg,
node, cluster-render).

Since 0.4.3 Cast requires cluster-render 0.9.3, since 0.4.5 0.10.0 (installed or updated first
from its own source): its recoveries (a KOMBI that fails every fetch after
a restart, DCSM heartbeats, paced uploads) and `fresh_ms`. cluster-render
0.9 has the cluster map give way to BMW's assisted driving view (taken out
while the KOMBI draws the view over the middle of the map area, back 1.5 s
after it goes); since 0.4.4 Cast's map layers send `yield: 0`, so the
CarPlay map stays shown under the view and is there the moment it goes. The
HUD still gives way to calls and pop-ups. `test/badge_perf_test.js`
checks the badge's route decision and the mode's recovery off the car.

**0.4.11:** the compact card's row names the step it stops at (no link to the
car; BMW turns not found, not allowed, refused; BMW sent nothing, or no turn)
and every step's reading: `n` the car's network (registered / KombiIF there),
`b` the route box's service (version / its subscription's answer, 0 taken /
messages), `g` the Guidance service (version / answer), `r` guiding / who
guides / the cluster's view, `s` screens with a box, `p` whether uid 5000's
vsomeip policy names 0xFB1B; `-` not known. The phone's own guidance (0.4.9)
is gone: with hook111 0.1.7, which copied it, no CarPlay picture came on the
car. hook111 0.1.8 is 0.1.6's library again.

**0.4.10:** "Dark cluster map: always" on the list (and the phone page): the
cluster map dark in the day too, whatever the car's day / night says, by
hook111's `/run/hook111/night` (0.1.6+), at once and at each start. The map app
decides whether it follows; Waze has a day / night setting of its own.

**0.4.9:** the compact card reads the phone's own route guidance: hook111
0.1.7 copies the phone's iAP2 guidance messages (0x5201, 0x5202) to
`/run/hook111/guide.sock`, and `cast-turncard` draws them (`turncard/iap_guidance.h`,
then waze-on-cluster's `guidance_hook`), with the phone's own units (miles and
feet too). BMW's route box is the second source, asked for in whatever version
the head unit has it. The reader runs as long as the compact card is chosen, so
it knows a route from its start. The list row, when no card shows, has the
counts: `car` guiding / who guides / the cluster's view / screens with a box,
`ph` the phone's messages here / guidance the hook saw / all it saw. Whether
the phone's guidance comes this way on a car is not confirmed yet.

**0.4.8:** the performance mode shows each picture when it comes. Two were
always held back: ffmpeg only knew a picture was whole once the next had begun
(`src/feed.js` now marks its end), and its raw writer, on several threads, kept
each until the next one (now one thread). With the kit's ffmpeg on an uneven
16 fps stream: 231 ms from the phone's picture to ours before, 14 ms after
(medians); the error in the time between two pictures 84 ms before, 9 ms after
(95 %). The rate is still the phone's own (Google Maps about 16 a second); the
list row and the phone page show it, with the longest wait. The compact card
also takes the manoeuvre from another screen's route box when BMW keeps the
cluster's empty (Central display area Off or Assisted Driving View): which
screens have one on a car is not known yet, the reader's notes name them.

**0.4.7:** the compact card's reader reaches the car: it runs with the HMI
user's groups from `/etc/group` (`mgu_someip`, the vsomeip routing manager's,
was missing: it started and heard nothing, and the map had no card at all),
and vsomeip's console log no longer lands among its pictures. Tested against
the real vsomeip and a stand-in for the car (`turncard/test/run.sh`). The
phone page shows the reader's last notes.

**0.4.6:** the compact turn card's reader starts on the car (0.4.5's
`cast-turncard` asked for the loader at `/lib64/...`, which the head unit
does not have, so it never started and the app's own card stayed); its
reasons are short enough for the iDrive row; Smoother map is removed; the
app's own card is back at the very top.

**The compact turn card** ("Directions card: the app's own / compact
(bottom)" on the iDrive list, "Compact directions card" on the phone page;
the app's own by default, since 0.4.5): in place of the map app's own
directions card, waze-on-cluster's turn card (Robert Nisipeanu's, built in:
[turncard/](turncard/README.md)), compact, on one line, at the bottom of the
cluster map below the phone's position arrow (x 364, y 418 of the 1088x480
map, as waze-on-cluster has it): the arrow, the distance, the road, the
arrival time and the time left. It shows the BMW navigation's route box,
which every CarPlay app that sends route guidance fills (Apple Maps, Google
Maps, Waze), so it looks the same in all of them and takes less of the map.
While it stands in, the phone is asked for the map alone (no cards of its
own). The app's own cards stay, and the list row says why:

- whenever there is no card to show (since 0.4.7): the compact card takes over
  with a manoeuvre, not before, and gives way 5 s after the last;
- until the reader (`cast-turncard`, started with the CarPlay map on the
  cluster) runs: without vsomeip 3 or the HMI's user it never does, and is
  tried again after 15 s, doubling to 5 min;
- while the cluster's Central display area (CAR › Settings › Displays ›
  Instrument cluster) is Off or Assisted Driving View: BMW keeps no route
  box for the cluster then.

Only on the cluster map, never on the HUD. `{"cmd":"cardStyle","style":"phone"|"compact"}`,
`POST /api/card-style`; the status's `card` says the style, whether the card
stands in, whether it shows, why not, and the navigation's state.

**The performance mode's map since 0.4.5** (cluster-render 0.10, required):
the 984x480 picture centred in a 1088x480 frame (black at x 0-51 and
1036-1087, where nothing showed before), the layer over the whole map, with
`map_updates`: cluster-render's map path, as waze-on-cluster's map has it
(the block dictionary for a direct 1088x480 map, exact writes trimmed to the
bytes that changed, superseded frames never copied). `always_packed` is no
longer sent for the map (it turns that path off); the HUD as before.

0.3.5's shape setting (a taller picture squeezed back) and its vignette are
gone: on the car the squeeze looked squashed and moved nothing.

The central-screen mirror (BMW's `winston-grabber` and the Google Maps
layouts) was removed in 0.3.0.

**Other tools' asks (0.3.11):** on the tools' bus
([native/vizualyse-bus](../vizualyse-bus/README.md)), while another tool asks
for `cluster-video` off, a play on the cluster map pauses (ffmpeg stopped, the
layer dropped; state `paused`, the status's `note` says who asks and why),
and `hud-video` the same for the HUD; it starts again once no tool asks. A
play started meanwhile waits paused; a stop forgets it. Steam asks for both
while a game runs. A URL stream starts again from where the stream is then (a
live one) or from its start. The Browser asks the same while in game mode.

## How it works

| Part | Runs as | Does |
|---|---|---|
| `server.js` | root | the page on port 8480 (token in the QR link), the QR code and the video layer through cluster-render, starts ffmpeg and the audio player |
| `proxy.js` | uid 12999 | an HTTP/CONNECT proxy on 127.0.0.1:8481; mgu-uplink routes this uid (never root) through the phone, and names resolve through the uplink's DNS, since the head unit's own resolver does not resolve internet names |
| `ffmpeg` | root | static build, reads the stream through the proxy and writes I420 frames (stdout) and S16LE 48 kHz stereo (fd 3) |
| `pcm_play.py` | root, mgu-python | plays the audio into SmartXbar's `CarPlayMain_CF_48_STEREO` source; makes the stream's lock as the system does first (since 0.3.9, the platform's player: before, a lock first made by root could silence CarPlay until a restart) |
| `console_out.js` | root | the media console output: frames into mgu-render's frame file `/dev/shm/mgu-video-vizualyse_cast` (MGVF, 3 slots), drawn by an mgu-render client in layer mode in the screen's app area |
| `firewall.js` | root | one in-memory nftables rule letting the phone reach port 8480 on `wlan0`; added at start (while on), removed at stop, when turned off and by the tool's `deactivate` |
| `control.js` | root | the iDrive app's socket, `/dev/shm/vizualyse-cast/ctl.sock`, mode 0660 in the Cast app's own group (found by its package name under `/var/opt/public/oap`; root only until it is installed; every Store app shares `tm_oap_app`, so that group was open to all of them before 0.3.8): status, stop, replay, carplay, hook111, carplayCards, carplayZoom, carplayCentre, carplayHudAlt, enable, disable, the cluster QR code, touch, speed; `{"ev":"list"}` to the app |
| `carplay_screen.js` | root | the CarPlay second screen: hook111's state, the size and the cluster view to ask for, ffmpeg's arguments (the preview's too) |
| `touch.js`, `touch_view.js` | root | the touch screen (above): its model from the last status, the QR code, the CarPlay preview's pictures, its actions; its three tabs as the kit's widgets |
| `ui_*.js`, `ui.*`, `touch_reader.py` | root (the reader: mgu-python, then `nobody`) | copies of the platform's touch kit (`tool/touch_ui`; synced, not committed) |

Frame sizes keep within cluster-render's 5500 KB/s upload ceiling: for a
stream URL 512x288 at 15 fps on the map and 480x270 at 15 fps on the HUD,
there in the band between its clipped top and the car's speed (25 % to 65 %
of the height); for the CarPlay second screen, the table above. The CarPlay
map is the exception: it goes at the phone's own size, and cluster-render's
governor (it sends only changed tiles, and a frame it can't cover packed,
then exact) keeps the link to the cluster within the cap. On the car
(2026-11-04, 936x480 at 20 fps, parked): ~14.5 fps reached the cluster, no
budget holds, 19 frames packed in 15 s. The cap protects that link: on a car
the cluster flashed black at 8000 KB/s. ffmpeg
decodes in software on the Atom A3960's four cores.

`test/carplay_test.js` (Node 8, the kit's ffmpeg) checks the second-screen
source off the car: a fake hook111, a real x264 stream through the tool's
ffmpeg arguments (with the touch screen's preview output too), and
server.js end to end. `test/touch_test.js` (Node 8) checks the touch screen:
every tab in every state lint clean, PNGs of the tabs, the preview's
buffers, and server.js end to end against a fake mgu-render client and
touch reader (`test/fake_*.js`): shown, a toggle, moving, List, a stream on
this screen and back, the CarPlay map's live preview (with ffmpeg:
`CAST_FFMPEG=...`; the end-to-end part on Linux).

Sound reaches the speakers while the audio manager has `CarPlayMain`
connected (CarPlay the source, or nothing else playing); the first play
after the head unit starts can take a while to connect.

## Build and install

`node tools/fetch_ffmpeg.js` (the tool's `build`) downloads the pinned
static ffmpeg into `build/`. `release/release.js` packs the tool kit and
publishes it in the fork's `catalog` release; add the fork as a Store source
on **Releases** and install **Cast to cluster**. It requires cluster-render,
mgu-python and mgu-uplink.

## Licenses

GPL-3.0-or-later (`LICENSE`). `cluster_render_client.js` is MPL-2.0
(`LICENSES/MPL-2.0.txt`), Robert Nisipeanu's client for
[cluster-render](https://github.com/robertnisipeanu/idrive-apps/tree/main/native/cluster-render). `qrcode.js` is Kazuhiko Arase's QR Code Generator,
MIT. The bundled ffmpeg is John Van Sickle's static build, GPLv3
(`ffmpeg-GPLv3.txt`). [THIRD-PARTY.md](THIRD-PARTY.md), shipped in the kit,
names the exact build, its libraries and where their source is.
