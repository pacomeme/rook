#include <stdbool.h>
#include <windows.h>

bool rook_reduce_motion(void) {
    BOOL enabled = TRUE;
    return SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &enabled, 0) && !enabled;
}
