#include <windows.h>
#include <mmsystem.h>
#include <stdbool.h>
#include <stdint.h>
#include <string.h>

void rook_feedback(const uint8_t *wav, size_t length, bool human) {
    (void)human;
    // PlaySound retains the memory until playback finishes or is stopped.
    static uint8_t current[44 + 4320 * 2];
    if (length > sizeof current) return;
    if (!PlaySoundW(NULL, NULL, 0)) return;
    memcpy(current, wav, length);
    (void)PlaySoundW((LPCWSTR)current, NULL, SND_MEMORY | SND_ASYNC | SND_NODEFAULT);
}
