/* The browser build (Emscripten). The engine keeps its own blocking loops; this file is
   where they hand control back to the browser, which draws, delivers input and plays
   audio only while no C code is running. ASYNCIFY (or JSPI) suspends the C stack across
   each EM_ASYNC_JS call below. */
#include "WEB.H"
#include "PRIVATE.H"

#include <SDL3/SDL_dialog.h>
#include <emscripten.h>
#include <emscripten/html5.h>
#include <stdio.h>

namespace {
/* A loop that pumps without presenting yields at least this often. */
const double PUMP_YIELD_MS = 8.0;
const int MAX_EXIT_HANDLERS = 32;

double s_lastYield = 0;
bool s_vsync = true;
bool s_exiting = false;
void (*s_exitHandlers[MAX_EXIT_HANDLERS])(void);
int s_exitHandlerCount = 0;
/* The engine's own time, without the browser's: for the page's tests. */
double s_busy = 0;
int s_frames = 0;
} // namespace

// clang-format off
/* The browser's next frame. A hidden page gets none, so there the loop goes on by timer:
   the engine must see that it lost the focus and stop its clock. */
EM_ASYNC_JS(void, Web_NextFrame, (), {
    await new Promise((done) => {
        if (document.hidden) { setTimeout(done, 100); return; }
        let frame = 0;
        const go = () => {
            cancelAnimationFrame(frame);
            document.removeEventListener("visibilitychange", go);
            done();
        };
        frame = requestAnimationFrame(go);
        document.addEventListener("visibilitychange", go);
    });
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
EM_JS(int, Web_TouchPoints, (), { return navigator.maxTouchPoints > 0 ? 1 : 0; });
EM_JS(void, Web_TellPageMessage, (const char *text), { if (Module["gameMessage"]) Module["gameMessage"](UTF8ToString(text)); });
EM_JS(void, Web_TellPageOver, (int code), { if (Module["gameOver"]) Module["gameOver"](code); });
// clang-format on

static void Yielding(void) { s_busy += emscripten_get_now() - s_lastYield; }
static void Resumed(void) { s_lastYield = emscripten_get_now(); }

static void Presented(void) {
    Yielding();
    s_frames++;
    if (s_vsync)
        Web_NextFrame();
    else
        Web_Turn();
    Resumed();
}

extern "C" {
EMSCRIPTEN_KEEPALIVE double Web_BusyMs(void) { return s_busy; }
EMSCRIPTEN_KEEPALIVE int Web_Frames(void) { return s_frames; }

/* The page calls this when it is hidden or closed: there may be no later moment. */
EMSCRIPTEN_KEEPALIVE void Web_Suspend(void) {
    if (!s_exiting)
        Platform_NotifySuspend();
}

bool Web_Init(void) {
    /* This file does the yielding; SDL's own would add a second one to every swap. */
    SDL_SetHint(SDL_HINT_EMSCRIPTEN_ASYNCIFY, "0");
    /* SDL's renderer has no vsync to ask for here and imitates one with a busy wait;
       Presented waits for the browser's frame instead. */
    SDL3_SetVSync(false);
    return SDL3_Init();
}

bool Web_HasTouch(void) { return Web_TouchPoints() != 0; }
void Web_SetVSync(bool enabled) { s_vsync = enabled; }

bool Web_Present(const PlatformFrame *frame) {
    const bool presented = SDL3_Present(frame);
    Presented();
    return presented;
}

void Web_GLSwap(void) {
    SDL3_GLSwap();
    Presented();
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
    Yielding();
    Web_Sleep((int)ms);
    Resumed();
}

bool Web_MessageBox(PlatformMessageKind, const char *, const char *message) {
    Web_TellPageMessage(message);
    return true;
}

/* Emscripten's SDL3 port has no folder dialog; the page hands over the game files before
   the engine starts. Answer "error", as SDL does when it cannot open one. */
void SDL_ShowOpenFolderDialog(SDL_DialogFileCallback callback, void *userdata, SDL_Window *,
                              const char *, bool) {
    SDL_SetError("The browser build has no folder dialog");
    if (callback)
        callback(userdata, NULL, -1);
}

/* A page is no terminal, though Emscripten says so of its console: the log then marks its
   errors in words, and a failure to start reaches Web_MessageBox. */
int isatty(int) { return 0; }

/* Emscripten's own suspends the C stack, which Web_Suspend must not do while the stack is
   already suspended. Nothing is lost: the page stores the saves after every closed file. */
int fsync(int) { return 0; }

/* Fullscreen is the page's. SDL leaves it for every windowed window it makes, which would
   undo what the player's press on Play asked for. */
EMSCRIPTEN_RESULT emscripten_exit_fullscreen(void) { return EMSCRIPTEN_RESULT_SUCCESS; }

/* The runtime outlives the game, and Emscripten then drops atexit() handlers. The engine
   saves its settings and closes its log in them, so cmake/web.cmake sends atexit() and
   exit() here and they run as on any other platform. */
int __wrap_atexit(void (*handler)(void)) {
    if (s_exitHandlerCount == MAX_EXIT_HANDLERS)
        return -1;
    s_exitHandlers[s_exitHandlerCount++] = handler;
    return 0;
}

void __real_exit(int code) __attribute__((noreturn));
void __wrap_exit(int code) __attribute__((noreturn));
void __wrap_exit(int code) {
    s_exiting = true;
    while (s_exitHandlerCount > 0)
        s_exitHandlers[--s_exitHandlerCount]();
    SDL_Quit();
    fflush(NULL);
    Web_TellPageOver(code);
    __real_exit(code);
}
}
