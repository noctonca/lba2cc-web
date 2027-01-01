/* The browser build (Emscripten). The engine keeps its own blocking loops; this file is
   where they hand control back to the browser, which draws, delivers input and plays
   audio only while no C code is running. ASYNCIFY (or JSPI) suspends the C stack across
   each EM_ASYNC_JS call below. */
#include "WEB.H"
#include "PRIVATE.H"

#include <SDL3/SDL_dialog.h>
#include <emscripten.h>
#include <stdio.h>

/* Emscripten's SDL3 port has no folder dialog; the page hands over the game files before
   the engine starts. Answer "error", as SDL does when it cannot open one. */
extern "C" void SDL_ShowOpenFolderDialog(SDL_DialogFileCallback callback, void *userdata, SDL_Window *,
                                         const char *, bool) {
    SDL_SetError("The browser build has no folder dialog");
    if (callback)
        callback(userdata, NULL, -1);
}

namespace {
double s_lastYield = 0;
WebTaskFn s_task = NULL;
/* A loop that pumps without presenting yields at least this often. */
const double PUMP_YIELD_MS = 8.0;
} // namespace

// clang-format off
EM_ASYNC_JS(void, Web_NextFrame, (), {
    await new Promise((done) => requestAnimationFrame(() => done()));
});
EM_ASYNC_JS(void, Web_Sleep, (int ms), {
    await new Promise((done) => setTimeout(done, ms));
});
/* A turn of the event loop without setTimeout's 4 ms minimum. */
EM_ASYNC_JS(void, Web_Turn, (), {
    await new Promise((done) => {
        const c = new MessageChannel();
        c.port1.onmessage = () => { c.port1.close(); done(); };
        c.port2.postMessage(0);
    });
});
// clang-format on

/* The engine's own time, without the browser's: for the page's tests. */
static double s_busy = 0;
static int s_frames = 0;
static void Yielding(void) { s_busy += emscripten_get_now() - s_lastYield; }
extern "C" EMSCRIPTEN_KEEPALIVE double Web_BusyMs(void) { return s_busy; }
extern "C" EMSCRIPTEN_KEEPALIVE int Web_Frames(void) { return s_frames; }

static void Resumed(void) {
    s_lastYield = emscripten_get_now();
    if (s_task)
        s_task();
}

// clang-format off
EM_JS(void, Web_AskFullscreen, (int on), { if (Module["setFullscreen"]) Module["setFullscreen"](!!on); });
EM_JS(void, Web_TellPageOver, (int code), { if (Module["gameOver"]) Module["gameOver"](code); });
EM_JS(int, Web_PageFullscreen, (), { return typeof document !== "undefined" && document.fullscreenElement ? 1 : 0; });
EM_JS(int, Web_TouchPoints, (), { return typeof navigator !== "undefined" && navigator.maxTouchPoints > 0 ? 1 : 0; });
// clang-format on

extern "C" {
/* Every exit() in the engine (cmake/web.cmake wraps it). The runtime outlives the game,
   so no atexit handler runs: stop the sound, write out the files and tell the page. */
void __real_exit(int code) __attribute__((noreturn));
void __wrap_exit(int code) __attribute__((noreturn));
void __wrap_exit(int code) {
    SDL_Quit();
    fflush(NULL);
    Web_TellPageOver(code);
    __real_exit(code);
}
void Web_SetFullscreen(bool fullscreen) { Web_AskFullscreen(fullscreen); }
bool Web_IsFullscreen(void) { return Web_PageFullscreen() != 0; }
bool Web_HasTouch(void) { return Web_TouchPoints() != 0; }

void Web_SetTask(WebTaskFn task) { s_task = task; }

void Web_Presented(bool vsync) {
    Yielding();
    s_frames++;
    if (vsync)
        Web_NextFrame();
    else
        Web_Turn();
    Resumed();
}

void Web_Pump(void) {
    if (emscripten_get_now() - s_lastYield >= PUMP_YIELD_MS) {
        Yielding();
        Web_Turn();
        Resumed();
    }
    SDL_PumpEvents();
}

void Web_Delay(uint32_t ms) {
    /* Long waits come back often enough to keep the music fed. */
    const double end = emscripten_get_now() + ms;
    Yielding();
    do {
        const double left = end - emscripten_get_now();
        Web_Sleep(left > 50 ? 50 : left > 0 ? (int)left
                                            : 0);
        Resumed();
    } while (emscripten_get_now() < end);
}
}
