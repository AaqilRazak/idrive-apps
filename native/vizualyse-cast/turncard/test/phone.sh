#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# The phone's own guidance end to end, without vsomeip: hook111's tap
# (native/hook111/test/guide_test.c, the hook's own code) as carplay's user
# sends a route, and cast-turncard, started as root, draws it.
#   sh turncard/build.sh && sh turncard/test/phone.sh [<binary>]
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
BIN=${1:-$HERE/../../build/cast-turncard}
IMAGE=cast-turncard-build:$(cksum < "$HERE/../image/Dockerfile" | cut -d' ' -f1)
T=$(mktemp -d "$HOME/.cache/cast-phone.XXXXXX"); trap 'rm -rf "$T"' EXIT
cp "$BIN" "$T/tc"; cp -R "$HERE/../../../hook111/src" "$HERE/../../../hook111/test" "$T/"
docker run --rm --platform linux/amd64 -v "$T:/t" "$IMAGE" bash -euc '
    cd /t; gcc -O1 -w -o /usr/bin/tap test/guide_test.c -ldl -lpthread
    ln -sf /lib64/ld-linux-x86-64.so.2 /lib/ld-linux-x86-64.so.2
    useradd -u 5000 hmi_5000; useradd -u 13002 cia_13002; useradd -u 4000 other; mkdir -p /run/hook111
    (sleep 8) | ./tc --compact --phone /run/hook111/guide.sock >/tmp/out 2>/tmp/err & P=$!
    sleep 1; su other -c "tap send /run/hook111/guide.sock" >/dev/null; sleep 0.3
    cp /tmp/out /tmp/out.other
    su cia_13002 -c "tap send /run/hook111/guide.sock"; wait $P || true
    bad=0; ok() { if [ "$2" = 1 ]; then echo "ok   $1"; else echo "FAIL $1"; bad=1; fi; }
    n() { grep -a -c "$1" "$2" || true; }
    ok "messages of another user: not taken" $([ "$(n "^card" /tmp/out.other)" = 0 ] && echo 1 || echo 0)
    ok "no vsomeip at all: it runs on, and says so" $(grep -q "no route box" /tmp/err && echo 1 || echo 0)
    cards=$(grep -a -o "card 1 360 34" /tmp/out | wc -l)
    ok "two cards for the two distances (got $cards)" $([ "$cards" = 2 ] && echo 1 || echo 0)
    ok "guiding, by CarPlay, the phone the source" $(grep -a -q "state 1 1 -1 1 0" /tmp/out && echo 1 || echo 0)
    ok "the route over: none" $([ "$(tail -c 60 /tmp/out | grep -a -c "none")" = 1 ] && echo 1 || echo 0)
    ./tc --example right "0.3 mi" "Main Street" >/tmp/want; tail -c 48960 /tmp/want >/tmp/want.px
    python3 - 2>/dev/null <<P || perl -e "local \$/; open F,q(/tmp/out);\$o=<F>;open G,q(/tmp/want.px);\$w=<G>; exit(index(\$o,\$w)>=0?0:1)" && ok "the first card is \"0.3 mi, Main Street\", a right, pixel for pixel" 1 || ok "the first card is as drawn from the same turn" 0
raise SystemExit(1)
P
    exit $bad'
