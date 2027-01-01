#!/bin/sh
# The game for a web browser (WebAssembly), into out/web. Needs Emscripten. docs/WEB.md.
# SOURCE_URL is the repository the page names as its source.
set -e
cd "$(dirname "$0")/../.."
SOURCE_URL=${SOURCE_URL:-https://github.com/LBALab/lba2-classic-community}
emcmake cmake -S . -B out/build/web -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DSDL3_DIR="$PWD/cmake/emscripten-sdl3" -DCMAKE_CXX_FLAGS=-std=gnu++98 -DGPURENDERER=OFF
cmake --build out/build/web --target lba2cc
commit=$(git rev-parse --short HEAD)
git diff --quiet HEAD -- || commit=$commit+changes
rm -rf out/web
mkdir -p out/web/fonts
sed -e "s/@COMMIT@/$commit/" -e "s|@SOURCE@|$SOURCE_URL/tree/$(git rev-parse HEAD)|" packaging/web/index.html > out/web/index.html
cp packaging/web/page.js packaging/web/zip.js packaging/web/diskfile.js out/build/web/SOURCES/lba2cc.js out/build/web/SOURCES/lba2cc.wasm out/web/
cp assets/fonts/ZillaSlab-Bold-CP850.ttf assets/fonts/OFL.txt out/web/fonts/
cp LICENSE out/web/LICENSE.txt
ls -l out/web
