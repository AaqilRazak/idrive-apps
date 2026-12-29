#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# cast-turncard against the real vsomeip 3.1.37.1 (the unit has 3.1.34) and a
# stand-in for the car (car.cpp), in Docker:
#
#   sh turncard/build.sh && sh turncard/test/run.sh [<binary>]
#
# As on the head unit: the bus's sockets open to group mgu_someip only,
# vsomeip logging to the console, the helper started as root. Passes when a
# card comes and nothing else is on the card's channel. (0.4.6 failed both:
# it ran without mgu_someip, and vsomeip's log went to stdout.)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
BIN=${1:-$HERE/../../build/cast-turncard}
CACHE=${CAST_VSOMEIP_CACHE:-$HOME/.cache/cast-vsomeip}
mkdir -p "$CACHE/ctx"
[ -d "$CACHE/src" ] || git clone -q --depth 1 -b 3.1.37.1 https://github.com/COVESA/vsomeip "$CACHE/src"
BASE=cast-turncard-build:$(cksum < "$HERE/../image/Dockerfile" | cut -d' ' -f1)
printf 'FROM %s\nRUN apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends cmake libboost-system-dev libboost-thread-dev libboost-filesystem-dev\n' "$BASE" > "$CACHE/ctx/Dockerfile"
docker build -q --platform linux/amd64 -t cast-vsomeip-test "$CACHE/ctx" >/dev/null
CAR=${CAR:-cluster}   # or other: the turn in another screen's box; older: other service versions; none: no route box (car.cpp)
mkdir -p "$CACHE/t-$CAR"; cp "$BIN" "$CACHE/t-$CAR/cast-turncard"
docker run --rm -e CAR="$CAR" --platform linux/amd64 -v "$HERE/..:/tc:ro" -v "$CACHE:/v" cast-vsomeip-test sh -euc '
    if [ ! -e /v/inst/lib/libvsomeip3.so.3 ]; then
        mkdir -p /v/b; cd /v/b; cmake ../src -DCMAKE_INSTALL_PREFIX=/v/inst >/v/cmake.log 2>&1; make -j4 install >/v/make.log 2>&1
    fi
    cd /tc; W=woc; export LD_LIBRARY_PATH=/v/inst/lib
    g++ -std=c++14 -O1 -I$W -Itest -I/v/inst/include test/car.cpp $W/route_box.cpp $W/turn_card.cpp $W/card_font.cpp \
        $W/card_font_data.cpp $W/card_pack.cpp $W/log.cpp -L/v/inst/lib -lvsomeip3 -lpthread -o /tmp/car
    groupadd -g 902 mgu_someip; groupadd -g 5000 hmi_5000; useradd -u 5000 -g 5000 -G mgu_someip hmi_5000
    cp /v/inst/lib/libvsomeip3*.so.3* /usr/lib/; ln -sf /lib64/ld-linux-x86-64.so.2 /lib/ld-linux-x86-64.so.2; ldconfig 2>/dev/null
    mkdir -p /etc/vsomeip
    echo "{\"unicast\":\"127.0.0.1\",\"logging\":{\"level\":\"info\",\"console\":\"true\",\"dlt\":\"false\"},\"routing\":\"car\",\"file-permissions\":{\"permissions-uds\":\"0660\"},\"service-discovery\":{\"enable\":\"false\"}}" > /etc/vsomeip/vsomeip.json
    sg mgu_someip /tmp/car >/tmp/car.log 2>&1 &
    sleep 3; chmod 1777 /tmp
    (sleep 16) | timeout 25 "/v/t-$CAR/cast-turncard" >/tmp/out 2>/tmp/err || true
    stray=$(grep -a -c "\[info\]\|\[warning\]\|\[error\]" /tmp/out || true)
    if [ "$CAR" = none ]; then
        last=$(grep -a "^state" /tmp/out | tail -1); echo "$last" | grep -q " 1 1 - - 0 - -$" && [ "$stray" = 0 ] && echo "ok   (none) says the route box is not offered: $last" && exit 0
        echo "FAIL (none) $last"; exit 1
    fi
    if grep -a -q "^card 1 360 34" /tmp/out && [ "$stray" = 0 ]; then echo "ok   ($CAR) a card from the car, nothing stray on its channel"; grep "route boxes" /tmp/err | tail -1
        last=$(grep -a "^state" /tmp/out | tail -1); v=5; [ "$CAR" = older ] && v=4
        echo "$last" | grep -q " 1 1 $v 0 [1-9][0-9]* [67] 0$" && echo "ok   ($CAR) every step told: $last" || { echo "FAIL ($CAR) the steps: $last"; exit 1; }
    else grep "route boxes" /tmp/err || true; echo "FAIL ($CAR) no card, or $stray stray lines"; tail -20 /tmp/err; exit 1; fi
'
