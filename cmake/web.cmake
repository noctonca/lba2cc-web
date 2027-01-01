# The WebAssembly build's link options.
#   LBA2_WEB_STACK_SWITCH  asyncify (every browser) or jspi (smaller and faster, newer browsers)
#   LBA2_WEB_THREADS       a real music thread; the site must then send COOP/COEP headers
#   LBA2_WEB_NODE          run under Node on the real file system, for tests/automation
set(LBA2_WEB_STACK_SWITCH asyncify CACHE STRING "asyncify or jspi")
option(LBA2_WEB_THREADS "Use pthreads (needs a cross-origin isolated page)" OFF)
option(LBA2_WEB_NODE "Build for Node on the real file system" OFF)
set(_web -sALLOW_MEMORY_GROWTH -sINITIAL_MEMORY=134217728 -sMAXIMUM_MEMORY=2147483648 -sSTACK_SIZE=4194304)
if(LBA2_WEB_NODE)
    list(APPEND _web -sNODERAWFS -sEXIT_RUNTIME -sENVIRONMENT=node)
else()
    # The runtime stays up after exit(): tearing it down while ASYNCIFY has the stack
    # suspended throws out of every later callback.
    # $Browser: SDL's 2D canvas, its way out where the browser refuses WebGL, calls it.
    list(APPEND _web "-sDEFAULT_LIBRARY_FUNCS_TO_INCLUDE=\$Browser" -Wl,--wrap=exit -sFORCE_FILESYSTEM -lidbfs.js -sINVOKE_RUN=0 -sEXIT_RUNTIME=0
        -sEXPORTED_RUNTIME_METHODS=FS,ENV,IDBFS,callMain -sEXPORTED_FUNCTIONS=_main)
    if(LBA2_WEB_STACK_SWITCH STREQUAL "jspi")
        list(APPEND _web -sJSPI)
    else()
        list(APPEND _web -sASYNCIFY -sASYNCIFY_STACK_SIZE=131072)
    endif()
endif()
if(LBA2_WEB_THREADS)
    list(APPEND _web -pthread -sPTHREAD_POOL_SIZE=2)
endif()
target_link_options(${LBA2_EXECUTABLE_NAME} PRIVATE ${_web})
