#include <stdbool.h>
#include <stdint.h>
#include <windows.h>
#include <commdlg.h>

void rook_prepare(void) {}
void rook_install_menu(uint64_t host) { (void)host; }

bool rook_light(void) {
    DWORD light = 1, size = sizeof light;
    return RegGetValueW(HKEY_CURRENT_USER,
        L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
        L"AppsUseLightTheme", RRF_RT_REG_DWORD, NULL, &light, &size) == ERROR_SUCCESS && light;
}

bool rook_window(void) {
    wchar_t executable[32768];
    DWORD length = GetModuleFileNameW(NULL, executable, 32768);
    if (!length || length >= 32768) return false;
    wchar_t command[] = L"Rook.exe --new-window";
    STARTUPINFOW startup = {0};
    startup.cb = sizeof startup;
    PROCESS_INFORMATION child = {0};
    if (!CreateProcessW(executable, command, NULL, NULL, FALSE, 0, NULL, NULL,
                        &startup, &child)) return false;
    CloseHandle(child.hThread);
    CloseHandle(child.hProcess);
    return true;
}

int64_t rook_path(uint32_t mode, uint8_t *out, size_t capacity) {
    if (!mode) return 0;
    wchar_t path[32768] = L"Game.pgn";
    if (mode == 1) path[0] = 0;
    OPENFILENAMEW panel = {0};
    panel.lStructSize = sizeof panel;
    panel.hwndOwner = GetActiveWindow();
    panel.lpstrFilter = L"Portable Game Notation (*.pgn)\0*.pgn\0";
    panel.lpstrFile = path;
    panel.nMaxFile = 32768;
    panel.lpstrDefExt = L"pgn";
    panel.Flags = OFN_EXPLORER | OFN_NOCHANGEDIR | OFN_PATHMUSTEXIST |
        (mode == 1 ? OFN_FILEMUSTEXIST : OFN_OVERWRITEPROMPT);
    if (!(mode == 1 ? GetOpenFileNameW(&panel) : GetSaveFileNameW(&panel)))
        return CommDlgExtendedError() ? -1 : 0;
    int n = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, path, -1,
                                (char *)out, (int)capacity, NULL, NULL);
    return n > 1 ? n - 1 : -1;
}

bool rook_reduce_motion(void) {
    BOOL enabled = TRUE;
    return SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &enabled, 0) && !enabled;
}
