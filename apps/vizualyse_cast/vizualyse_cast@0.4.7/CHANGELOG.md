# Changelog

## 0.4.7

- The directions card's row names the step the compact card stops at, with
  every step's reading after it, and starts shorter so it all fits. Needs
  Cast to cluster 0.4.11 (required).

## 0.4.6

- "Dark cluster map" after the directions card: with the car's day / night,
  or always dark. Needs Cast to cluster 0.4.10 (required).

## 0.4.5

- The performance mode's row shows how many map pictures a second the phone
  sends, and the longest wait between two. Needs Cast to cluster 0.4.8
  (required).

## 0.4.4

- The "Smoother map" row is gone (Cast to cluster 0.4.6 drops the option).
- The directions card's row says why the compact card waits in a few
  words that fit the row ("compact, app's own for now - reader: ...").
  Needs Cast to cluster 0.4.6 (required).

## 0.4.3

- Two rows after the experimental performance mode: "Directions card" (the
  map app's own, or compact: waze-on-cluster's turn card at the bottom of
  the cluster map, with why it waits when it can't stand in yet) and
  "Smoother map" (the CarPlay map at 3/4 size, stretched back: more frames
  while the map moves, a little softer). A press toggles each. Needs Cast to
  cluster 0.4.5 (required): an older one shows "needs Cast to cluster 0.4.5"
  and the rows can't be pressed.

## 0.4.2

- Two rows on the list, after the HUD alternate mode: "Show the car's
  badge" (the model badge over the map while no route; during a route the
  CarPlay map over it, never BMW's turn box) and "Experimental performance
  mode". A press toggles each, as the directions card's row does. Needs
  Cast to cluster 0.4.2 (required): an older one shows "needs Cast to
  cluster 0.4.2" and the row can't be pressed.

## 0.4.1

- The touch screen stays while driving (platform app/touch_mode 1.1.0):
  the car pulling away no longer brings the list back, and Touch screen
  opens it while moving (the CarPlay map's settings on the move). Needs
  Cast 0.4.1 (the tool no longer hides it above 3 km/h).

## 0.4.0

- The touch screen first: opening the app opens the tool's touch screen by
  itself (while parked, where mgu-render is installed): Cast (the QR code,
  the stream with Stop, play the last stream again, on / off, the QR code
  on the cluster), CarPlay (a live preview of the map, Map on Cluster / HUD,
  zoom, the five switches) and Info. Its List button (top right), BACK or
  the car starting to move bring this list back; the list's new first row,
  Touch screen, opens it again (platform app/touch_mode). Without
  mgu-render the app stays on its list.
- The app reads the car's speed (Vehicle2, in the manifest) and sends it to
  the tool, and holds the tool's socket while it runs, not only while its
  page shows.
- The list keeps every control, also while driving. Its texts are plain
  ASCII now (`-` for the dashes, `...`).
- Requires vizualyse-cast 0.4.0.

## 0.3.6

- No change to the page: its shared file (the QR code) now comes
  from the platform's modules, byte for byte as before.

## 0.3.5

- CarPlay directions card: on / off, and CarPlay time / distance card: on /
  off. Each applies at once on the cluster (no reconnect).
- CarPlay map: zoom in / zoom out, while the CarPlay picture plays.
- CarPlay: centre the map now switches at once too.
- The "CarPlay cluster view" button is gone (the two card buttons replace
  it).
- Requires vizualyse-cast 0.3.7 (and hook111 0.1.5 for the live changes).

## 0.3.4

- CarPlay: centre the map: on / off (on by default). The phone centres the
  car on the cluster, with the directions card above it, from its next
  connection. Needs hook111 0.1.4.
- CarPlay HUD alternate mode: on / off (off by default). Off, the HUD shows
  the cluster's centred picture; on, the wide picture that fills the HUD.
- The cluster map at the phone's own size (sharper), at up to 20 fps.
- The CarPlay shape and vignette buttons are gone (the squeezed shapes looked
  squashed and didn't move Google Maps' layout).
- Requires vizualyse-cast 0.3.6.

## 0.3.3

- CarPlay shape: normal / taller (x1.25) / tall (x1.5). The phone is asked
  to draw that much taller, from its next connection, and the picture is
  squeezed back into the cluster band. Experimental: to see whether the
  phone moves the directions card for a taller screen.
- CarPlay vignette: on / off. A light darkening towards the corners, added
  by the Cast tool.
- Requires vizualyse-cast 0.3.5.

## 0.3.2

- CarPlay cluster view: map and directions / map only / directions only.
  Each press picks the next. The phone is asked for that view from its next
  connection. Experimental: whether the phone follows it hasn't been seen on
  the car yet.
- Requires vizualyse-cast 0.3.4.

## 0.3.1

- CarPlay second screen: on / off. Sets hook111's mode (alt or off) for this
  start and saves it for later starts; says when a change applies only from
  the phone's next connection or the next start. Off stops a second screen
  that is playing.
- Requires vizualyse-cast 0.3.1.

## 0.3.0

- CarPlay map on the cluster / on the HUD: CarPlay's own second screen (its
  cluster map), through hook111, in place of mirroring the central screen.
  Available only while hook111 is armed and ready.
- The central-screen mirror and its Google Maps layouts are gone.
- Requires vizualyse-cast 0.3.0.

## 0.2.0

- Cast to cluster on/off on the page: off stops what plays, hides the QR
  code and closes the phone page.
- Mirror Google Maps on the cluster (banner, map and readouts stacked) and on
  the HUD (banner and readouts beside the map), from the central screen.
- The QR code on the cluster is off by default: with navigation up the
  cluster draws its direction list over it. This page always shows it.
- Requires vizualyse-cast 0.2.0.

## 0.1.0

- The page: status, the phone link as a QR code and as text, Stop, Play last
  on the cluster map / the HUD / this screen, the cluster QR code on or off.
