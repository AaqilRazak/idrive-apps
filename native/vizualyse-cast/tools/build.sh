#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# The kit's build (component.json "build"): the pinned static ffmpeg, then
# cast-turncard in Docker (turncard/build.sh), both into build/.
set -eu
cd "$(dirname "$0")/.."
node tools/fetch_ffmpeg.js
sh turncard/build.sh build
