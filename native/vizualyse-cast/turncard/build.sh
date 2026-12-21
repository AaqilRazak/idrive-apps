#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# Builds cast-turncard for the head unit (x86-64 Linux, glibc 2.27, the
# unit's libstdc++ ABI) in Docker, in waze-on-cluster's own build image
# (image/Dockerfile, cluster-render's at the commit woc/VERSION names):
#
#   sh turncard/build.sh [<out dir>]        (default: build/)
#
# vsomeip is not linked: woc/guidance_link.cpp loads the unit's
# libvsomeip3.so.3 at run time, and the check at the end makes sure the
# binary needs nothing but glibc, libstdc++, libgcc and libdl.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HERE/../build}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
IMAGE=cast-turncard-build:$(cksum < "$HERE/image/Dockerfile" | cut -d' ' -f1)
docker image inspect "$IMAGE" >/dev/null 2>&1 ||
    docker build --platform linux/amd64 -t "$IMAGE" "$HERE/image"
docker run --rm --platform linux/amd64 --user "$(id -u):$(id -g)" \
    -v "$HERE:/src:ro" -v "$OUT:/out" -w /src "$IMAGE" sh -euc '
    g++ -std=c++14 -O2 -g0 -Wall -Wextra -Werror -fvisibility=hidden -ffunction-sections -fdata-sections \
        -Iwoc -isystem include/vsomeip/interface -pthread \
        main.cpp woc/guidance_link.cpp woc/guidance_hook.cpp woc/route_box.cpp woc/turn_card.cpp \
        woc/card_font.cpp woc/card_font_data.cpp woc/card_pack.cpp woc/log.cpp \
        -Wl,--dynamic-linker=/lib/ld-linux-x86-64.so.2 -Wl,--gc-sections -Wl,--as-needed -Wl,--build-id=sha1 \
        -ldl -o /out/cast-turncard.tmp
    strip /out/cast-turncard.tmp
    # the head unit loader is /lib/ld-linux-x86-64.so.2: it has no /lib64
    # (knowledge/head-unit.md), and a binary asking for /lib64 does not start
    interp=$(readelf -l /out/cast-turncard.tmp | sed -n "s/.*Requesting program interpreter: \(.*\)]/\1/p")
    if [ "$interp" != "/lib/ld-linux-x86-64.so.2" ]; then
        echo "cast-turncard asks for the loader $interp, not /lib/ld-linux-x86-64.so.2" >&2; exit 1
    fi
    # nothing but the C and C++ runtimes: never libvsomeip3 (loaded at run time)
    needed=$(readelf -d /out/cast-turncard.tmp | sed -n "s/.*(NEEDED).*\[\(.*\)\]/\1/p" | sort | tr "\n" " ")
    for lib in $needed; do
        case "$lib" in
            libc.so.6|libm.so.6|libdl.so.2|libpthread.so.0|libstdc++.so.6|libgcc_s.so.1) ;;
            *) echo "cast-turncard needs $lib" >&2; exit 1 ;;
        esac
    done
    # glibc 2.27 and GLIBCXX 3.4.24 at most (Ubuntu 18.04, the unit)
    if objdump -T /out/cast-turncard.tmp | grep -Eo "GLIBC_2\.(2[89]|3[0-9])|GLIBCXX_3\.4\.(2[5-9]|3[0-9])" | head -1 | grep -q .; then
        echo "cast-turncard needs a newer glibc or libstdc++ than the unit has" >&2; exit 1
    fi
    mv /out/cast-turncard.tmp /out/cast-turncard
    echo "cast-turncard: $(stat -c %s /out/cast-turncard) bytes, loader $interp, needs: $needed"
'
