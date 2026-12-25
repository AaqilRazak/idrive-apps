# cast-turncard

The compact turn card's source for Cast to cluster (0.4.5): the BMW
navigation's next manoeuvre, as its route box on the cluster has it, drawn
as waze-on-cluster's turn card. Every CarPlay navigation app that sends
route guidance fills that box (Apple Maps, Google Maps, and Waze since its
December 2026 update), so one card looks the same in all of them.

The reading and the drawing are Robert Nisipeanu's, from
[idrive-apps](https://github.com/robertnisipeanu/idrive-apps)
`native/waze-on-cluster/src` (and `native/cluster-render/src/log.*`), copied
into `woc/` at the commit `woc/VERSION` names, with one change (marked "Cast to
cluster's" in `route_box.*` and `guidance_link.*`, 0.4.8): every screen's route
box is read, and the card has another's while the cluster's is empty. `main.cpp` only runs
them and hands the pictures to `src/turncard.js` on stdout (its protocol is
in both files). To take a newer version, copy the same files at a later
commit, make that change again, write it into `woc/VERSION`, rebuild and run the tests.

| Part | What | Licence |
|---|---|---|
| `main.cpp` | runs the reader, drops to the HMI's user, the stdout protocol | GPL-3.0-or-later |
| `woc/guidance_link.*`, `route_box.*`, `guidance_hook.*`, `guided_card.h`, `arrival.h`, `cluster_nav_view.h` | the route box, the guidance state, the arrival time, read over SOME/IP (GuidanceEventList 0xFB1B, Guidance 0xFB1A, KombiIF 0xB51B, Vehicle 0xB510) as uid 5000 | GPL-3.0-or-later |
| `woc/turn_card.*`, `card_font.*`, `card_pack.*` | the card's drawing | GPL-3.0-or-later |
| `woc/card_font_data.cpp` | Roboto, pre-rendered | Apache-2.0 (`LICENSES/Apache-2.0.txt`, shipped as `LICENSE-Apache-2.0.txt`) |
| `woc/log.*` | cluster-render's log | GPL-3.0-or-later |
| `include/vsomeip/interface` | vsomeip's interface headers (COVESA), to compile against; the binary does not link vsomeip: it loads the unit's `libvsomeip3.so.3` at run time | MPL-2.0 (`include/vsomeip/LICENSE`) |
| `image/Dockerfile` | cluster-render's build image (Ubuntu 18.04, gcc 7.5: the unit's glibc 2.27 and libstdc++) | GPL-3.0-or-later |

```sh
sh turncard/build.sh            # build/cast-turncard (Docker, linux/amd64)
build/cast-turncard --example right "300 m" "Main Street" 14:05 "12 min" > card   # one card, no vsomeip
```

`sh turncard/test/run.sh` runs it against the real vsomeip and a stand-in for
the car. `build.sh` checks the binary needs nothing but glibc 2.27 and libstdc++ (no
vsomeip). Started by Cast as root, `cast-turncard` drops to `hmi_5000` with
its groups from `/etc/group` (`mgu_someip`, the routing manager's, is the one it
cannot do without), `mgu_ufipc` and `tm_oap_app` (waze-on-cluster's service user),
whose vsomeip security policy allows reading those services; it refuses to
read them as root. Without vsomeip, or without that user, it says why
(`error ...`) and ends, and Cast keeps the map app's own cards.
