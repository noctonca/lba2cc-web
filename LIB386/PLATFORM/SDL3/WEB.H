#pragma once
#include <PLATFORM/PLATFORM.H>

/* The browser build's side of the SDL3 backend: see WEB.CPP. */
extern "C" {
bool Web_Init(void);
bool Web_HasTouch(void);
void Web_SetVSync(bool enabled);
bool Web_Present(const PlatformFrame *frame);
void Web_GLSwap(void);
void Web_Pump(void);
void Web_Delay(uint32_t ms);
bool Web_MessageBox(PlatformMessageKind kind, const char *title, const char *message);
}
