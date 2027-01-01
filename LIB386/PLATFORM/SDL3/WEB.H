#pragma once
#include <stdint.h>
/* The browser build's yields: see WEB.CPP. */
typedef void (*WebTaskFn)(void);
extern "C" {
void Web_SetTask(WebTaskFn task); /* run after every yield: the music feed */
void Web_Presented(bool vsync);
void Web_Pump(void);
void Web_Delay(uint32_t ms);
void Web_SetFullscreen(bool fullscreen);
bool Web_IsFullscreen(void);
bool Web_HasTouch(void);
}
