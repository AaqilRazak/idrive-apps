# hook111: CarPlay cluster map (stream 111)

**Experimental.** A library preloaded into the head unit's stock `carplay`
20.40.2 (Cinemo `libNmeCarPlay.so`, which supports one screen) that adds
CarPlay's second screen: the phone's instrument-cluster view, AirPlay screen
stream 111. It hands the stream out as Annex-B H.264 on `127.0.0.1:6111`, where
Cast to cluster (`native/vizualyse-cast`) reads it for the cluster map or the
HUD. How it was found and what the car showed: [`re/STATUS.md`](../../re/STATUS.md).

Only for this build of `carplay`: the hook checks the library's sha256 and
build-id and stays out of anything else.

## On the unit

Nothing on `/` changes. At every start `hook111-arm.service` (before
`carplay`) decides whether to arm the hook: it writes `/run/hook111/env`, which
`carplay`'s drop-in reads, so every reboot starts stock unless it arms again.
After two failed starts in a row (a crash seen by `hook111-health`, or no
healthy mark) `carplay` starts stock until `reset`.

```sh
/var/opt/hook111/current/hook111-arm.sh status    # this start, the last ones, the mode
/var/opt/hook111/current/hook111-arm.sh mode alt  # off (as stock) | alt (second screen) | full
/var/opt/hook111/current/hook111-arm.sh disable   # stock from the next start; enable / reset
```

A fresh install arms in mode `off`: the hook is loaded but answers the phone
as stock. `alt` offers the second screen from the phone's next connection.
`full` also offers `viewAreas`, which the phone refused on the car: don't use
it. The mode applies at once (the hook reads it at each SETUP); never restart
`carplay` by hand. `/run/hook111/log/` holds the status file and a plist log
of the session (at most 500 files).

Cast writes the cluster's controls to `/run/hook111/` (`url`, `viewarea`,
`zoom`, and the size, view and safe area read at the phone's next
connection). The scene (`url`) goes to the phone as `showUI` at each new
stream and on a change, then again 1, 4 and 10 s later; `ui_acked=1` in the
status means the phone answered it. Day / night follows the car's own
`SetNightMode` (0.1.6): the cluster's `/info` record declares it and
`setNightMode {uuid}` goes to the cluster on each change. `night=`,
`night_car=` and `night_acked=` are in the status, and
`echo night > /run/hook111/night` (or `day`) forces it until removed.

The phone's route guidance (0.1.7): the phone's iAP2 messages pass through
the command call the hook already wraps (`iAPSendMessage`). RouteGuidanceUpdate
(0x5201) and its manoeuvres (0x5202) are copied, one datagram each, to
`/run/hook111/guide.sock` while something (vizualyse-cast 0.4.9) listens there.
Only read, never waited for, never logged; no other message leaves. The status
has `iap_seen`, `guide_seen`, `guide_sent` and `guide_errno`. It uses no
function of the library the hook did not use before.

## Build and test

```sh
gcc -o guide_test native/hook111/test/guide_test.c -ldl -lpthread   # Linux: the route guidance tap, no BMW code
sh native/hook111/build.sh                     # build/libhook111.so, in image/Dockerfile (glibc 2.27)
node release/release.js check hook111          # two clean kit builds, compared byte for byte
re/run.sh harness-setup 20.40.2                # these sources in the unit's real library
re/run.sh harness-preload 20.40.2
re/run.sh harness-annexb
re/run.sh deploy-test 20.40.2                  # hook111-arm.sh on the unit's busybox
```

The `re/` tests need the unit's root file system in a docker volume
(`re/README.md`); no BMW or Cinemo bytes are in this repository.
`bench/make_command.py` writes a command for the bench channel.
