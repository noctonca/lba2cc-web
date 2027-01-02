# LBA2 Classic Community in a web browser

A build for WebAssembly. A page asks for the folder the game is
installed in, and the game runs in the browser on those files. No game data is
served and nothing is uploaded.

## Build

Needs [Emscripten](https://emscripten.org) (tried with 7.0.0), CMake and Ninja:

```sh
bash packaging/web/build.sh        # into out/web
python3 -m http.server -d out/web  # then open http://localhost:8000
```

Any static host will do, GitHub Pages included: the build uses no threads, so it
needs no special headers. `SOURCE_URL` sets the repository the page links to as
its source.

## How it works

- **The engine keeps its blocking loops.** `LIB386/PLATFORM/SDL3/WEB.CPP` hands
  control back to the browser when a frame is presented, in waits, and in loops
  that only pump events. Emscripten's ASYNCIFY suspends the C stack across each
  of those. `LBA2_WEB_STACK_SWITCH=jspi` uses the browser's own stack switching
  instead: smaller, but newer browsers only.
- **Music** is fed from the audio device's callback instead of from a thread
  (`PumpProducer` in `LIB386/AIL/SDL/STREAM.CPP`).
- **Leaving.** Emscripten drops `atexit()` handlers in a page, and the engine saves its
  settings in one, so `WEB.CPP` keeps them and runs them on `exit()`. A hidden or
  closed tab saves the settings through the suspend handler, as on a console.
- **The game files** are handed over by `packaging/web/page.js`. Small ones are
  copied into memory. Films, voices and disc images stay on disk and are read as
  the game asks (`diskfile.js`).
- **Saves and settings** are in the browser's storage for the site (the user folder,
  `/lba2cc-user`). The page exports them as a `.zip`, and imports such a
  `.zip`, a zipped user folder of another version, or `.lba` and `lba2.cfg` files. Only one tab can
  have the game open: each writes back its whole set, so two would undo each other.
- **Arguments for tests**, on localhost only: `?arg=` adds one command-line argument, repeatable,
  and `?env=NAME=VALUE` an environment variable.

`-DLBA2_WEB_NODE=ON` with the null platform and sound backends builds the engine
for Node on the real file system, which runs `tests/automation`.

## Limits

- **A browser may clear its storage.** Safari does after seven days of use
  without a visit to the site. Export the saves from the page.
- **No rounding modes.** WebAssembly always rounds to nearest, and the polygon
  fillers want rounding toward zero. `POLYREAL.H` truncates its conversions by
  hand; the divisions still round to nearest, so a few pixels differ.
- **The software renderer only.** The OpenGL renderer does not start yet.
- **WebGL is used when the browser allows it.** Some refuse it or ask first
  (LibreWolf); the game then draws on a plain 2D canvas.
- **Fullscreen** is the page's, not a row in the menu: a button, and on a phone the press on
  Play. iPhones have none.
- **The browser says "upload"** when it asks about the game folder. That is its word for
  letting the page read it; nothing leaves the device.
