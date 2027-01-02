#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <winhttp.h>
#include <shellapi.h>
#include <process.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define ROOK_UPDATE_URL_MAX 2048u
#define ROOK_UPDATE_BODY_MAX 65536u

static SRWLOCK g_update_lock = SRWLOCK_INIT;
static bool g_update_in_flight = false;
static bool g_update_ready = false;
static uint8_t *g_update_buf = NULL;
static size_t g_update_len = 0;

typedef struct {
    char url[ROOK_UPDATE_URL_MAX + 1];
    char ua[257];
    char etag[513];
} RookUpdateJob;

static bool env_truthy_w(const wchar_t *name) {
    wchar_t v[32];
    DWORD n = GetEnvironmentVariableW(name, v, (DWORD)(sizeof(v) / sizeof(v[0])));
    if (n == 0 || n >= sizeof(v) / sizeof(v[0])) return false;
    return wcscmp(v, L"0") != 0 && _wcsicmp(v, L"false") != 0 && _wcsicmp(v, L"no") != 0;
}

static bool has_ctl_or_space(const uint8_t *s, size_t n) {
    for (size_t i = 0; i < n; i++) {
        if (s[i] <= 32 || s[i] == 127) return true;
    }
    return false;
}

static bool has_crlf(const uint8_t *s, size_t n) {
    for (size_t i = 0; i < n; i++) {
        if (s[i] == '\r' || s[i] == '\n' || s[i] == '\0') return true;
    }
    return false;
}

static bool url_allowed(const uint8_t *s, size_t n, bool allow_loopback_env) {
    if (!s || n == 0 || n > ROOK_UPDATE_URL_MAX || has_ctl_or_space(s, n)) return false;
    if (n > 8 && memcmp(s, "https://", 8) == 0) return true;
    if (allow_loopback_env) {
        wchar_t ov[64];
        DWORD len = GetEnvironmentVariableW(L"ROOK_UPDATE_URL", ov, (DWORD)(sizeof(ov) / sizeof(ov[0])));
        if (len > 0 && len < sizeof(ov) / sizeof(ov[0]) &&
            (wcsncmp(ov, L"http://127.0.0.1:", 17) == 0 ||
             wcsncmp(ov, L"http://127.0.0.1/", 17) == 0 ||
             wcsncmp(ov, L"http://localhost:", 17) == 0 ||
             wcsncmp(ov, L"http://localhost/", 17) == 0)) {
            if ((n > 17 && memcmp(s, "http://127.0.0.1:", 17) == 0) ||
                (n > 17 && memcmp(s, "http://127.0.0.1/", 17) == 0) ||
                (n > 17 && memcmp(s, "http://localhost:", 17) == 0) ||
                (n > 17 && memcmp(s, "http://localhost/", 17) == 0)) {
                return true;
            }
        }
    }
    return false;
}

static wchar_t *utf8_to_wide(const char *s) {
    int need = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s, -1, NULL, 0);
    if (need <= 0) return NULL;
    wchar_t *w = (wchar_t *)malloc((size_t)need * sizeof(wchar_t));
    if (!w) return NULL;
    if (MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s, -1, w, need) != need) {
        free(w);
        return NULL;
    }
    return w;
}

static void store_result(const uint8_t *bytes, size_t len) {
    uint8_t *copy = NULL;
    if (len > 0) {
        copy = (uint8_t *)malloc(len);
        if (copy) memcpy(copy, bytes, len);
        else len = 0;
    }
    AcquireSRWLockExclusive(&g_update_lock);
    free(g_update_buf);
    g_update_buf = copy;
    g_update_len = len;
    g_update_ready = true;
    g_update_in_flight = false;
    ReleaseSRWLockExclusive(&g_update_lock);
}

static void store_error(const char *msg) {
    char buf[256];
    int n = snprintf(buf, sizeof(buf), "ERR\n%s", (msg && msg[0]) ? msg : "network error");
    if (n < 0) n = 0;
    if ((size_t)n >= sizeof(buf)) n = (int)sizeof(buf) - 1;
    store_result((const uint8_t *)buf, (size_t)n);
}

static unsigned __stdcall update_worker(void *arg) {
    RookUpdateJob *job = (RookUpdateJob *)arg;
    wchar_t *wurl = utf8_to_wide(job->url);
    wchar_t *wua = utf8_to_wide(job->ua[0] ? job->ua : "Rook");
    wchar_t *wetag = job->etag[0] ? utf8_to_wide(job->etag) : NULL;
    free(job);

    HINTERNET session = NULL, connect = NULL, request = NULL;
    if (!wurl || !wua) {
        store_error("invalid URL");
        goto cleanup;
    }

    URL_COMPONENTSW uc;
    ZeroMemory(&uc, sizeof(uc));
    uc.dwStructSize = sizeof(uc);
    wchar_t host[256];
    wchar_t path[ROOK_UPDATE_URL_MAX + 1];
    uc.lpszHostName = host;
    uc.dwHostNameLength = (DWORD)(sizeof(host) / sizeof(host[0]));
    uc.lpszUrlPath = path;
    uc.dwUrlPathLength = (DWORD)(sizeof(path) / sizeof(path[0]));
    if (!WinHttpCrackUrl(wurl, 0, 0, &uc) || uc.dwHostNameLength == 0) {
        store_error("invalid URL");
        goto cleanup;
    }

    session = WinHttpOpen(wua, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                          WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!session) {
        session = WinHttpOpen(wua, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                              WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    }
    if (!session) {
        store_error("could not start HTTP session");
        goto cleanup;
    }
    (void)WinHttpSetTimeouts(session, 15000, 15000, 15000, 15000);

    connect = WinHttpConnect(session, host, uc.nPort, 0);
    if (!connect) {
        store_error("could not connect");
        goto cleanup;
    }

    DWORD flags = (uc.nScheme == INTERNET_SCHEME_HTTPS) ? WINHTTP_FLAG_SECURE : 0;
    request = WinHttpOpenRequest(connect, L"GET", path[0] ? path : L"/", NULL,
                                 WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
    if (!request) {
        store_error("could not create request");
        goto cleanup;
    }
    DWORD redirect = WINHTTP_OPTION_REDIRECT_POLICY_DISALLOW_HTTPS_TO_HTTP;
    if (!WinHttpSetOption(request, WINHTTP_OPTION_REDIRECT_POLICY, &redirect, sizeof(redirect))) {
        store_error("could not set redirect policy");
        goto cleanup;
    }
    (void)WinHttpAddRequestHeaders(request, L"Accept: application/json\r\n", (DWORD)-1, WINHTTP_ADDREQ_FLAG_ADD);
    if (wetag) {
        size_t hlen = wcslen(wetag) + 24;
        wchar_t *hdr = (wchar_t *)malloc(hlen * sizeof(wchar_t));
        if (hdr) {
            swprintf(hdr, hlen, L"If-None-Match: %s\r\n", wetag);
            (void)WinHttpAddRequestHeaders(request, hdr, (DWORD)-1, WINHTTP_ADDREQ_FLAG_ADD);
            free(hdr);
        }
    }

    if (!WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0,
                            WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
        !WinHttpReceiveResponse(request, NULL)) {
        store_error("network error");
        goto cleanup;
    }

    DWORD status = 0, status_sz = sizeof(status);
    if (!WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                             WINHTTP_HEADER_NAME_BY_INDEX, &status, &status_sz, WINHTTP_NO_HEADER_INDEX)) {
        store_error("missing HTTP status");
        goto cleanup;
    }

    if (status == 304) {
        store_result((const uint8_t *)"304\n", 4);
        goto cleanup;
    }
    if (status != 200) {
        char msg[64];
        snprintf(msg, sizeof(msg), "HTTP %lu", (unsigned long)status);
        store_error(msg);
        goto cleanup;
    }

    char etag_u8[512] = {0};
    wchar_t etag_w[512];
    DWORD etag_bytes = sizeof(etag_w);
    if (WinHttpQueryHeaders(request, WINHTTP_QUERY_ETAG, WINHTTP_HEADER_NAME_BY_INDEX,
                            etag_w, &etag_bytes, WINHTTP_NO_HEADER_INDEX)) {
        int n = WideCharToMultiByte(CP_UTF8, 0, etag_w, -1, etag_u8, (int)sizeof(etag_u8), NULL, NULL);
        if (n <= 0) etag_u8[0] = '\0';
        for (size_t i = 0; etag_u8[i]; i++) {
            if (etag_u8[i] == '\r' || etag_u8[i] == '\n') { etag_u8[i] = '\0'; break; }
        }
    }

    size_t prefix_len = strlen(etag_u8) + 5;
    uint8_t *buf = (uint8_t *)malloc(prefix_len + ROOK_UPDATE_BODY_MAX + 1);
    if (!buf) {
        store_error("out of memory");
        goto cleanup;
    }
    int written = snprintf((char *)buf, prefix_len + 1, "200\n%s\n", etag_u8);
    if (written < 0) {
        free(buf);
        store_error("format error");
        goto cleanup;
    }
    size_t total = (size_t)written;
    size_t body = 0;
    for (;;) {
        DWORD avail = 0;
        if (!WinHttpQueryDataAvailable(request, &avail)) {
            free(buf);
            store_error("read error");
            goto cleanup;
        }
        if (avail == 0) break;
        if (avail > ROOK_UPDATE_BODY_MAX - body) {
            free(buf);
            store_error("manifest exceeds size limit");
            goto cleanup;
        }
        DWORD got = 0;
        if (!WinHttpReadData(request, buf + total, avail, &got)) {
            free(buf);
            store_error("read error");
            goto cleanup;
        }
        if (got == 0) break;
        total += got;
        body += got;
    }
    store_result(buf, total);
    free(buf);

cleanup:
    if (request) WinHttpCloseHandle(request);
    if (connect) WinHttpCloseHandle(connect);
    if (session) WinHttpCloseHandle(session);
    free(wurl);
    free(wua);
    free(wetag);
    return 0;
}

bool rook_update_disabled(void) {
    if (env_truthy_w(L"ROOK_DISABLE_UPDATES")) return true;
    HKEY roots[2] = { HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER };
    for (int i = 0; i < 2; i++) {
        DWORD val = 0, size = sizeof(val);
        if (RegGetValueW(roots[i], L"SOFTWARE\\Policies\\Rook", L"DisableUpdates",
                         RRF_RT_REG_DWORD, NULL, &val, &size) == ERROR_SUCCESS && val != 0) {
            return true;
        }
    }
    return false;
}

bool rook_update_start(
    uint64_t host,
    const uint8_t *url_ptr, size_t url_len,
    const uint8_t *ua_ptr, size_t ua_len,
    const uint8_t *etag_ptr, size_t etag_len
) {
    (void)host;
    if (!url_allowed(url_ptr, url_len, true)) return false;
    if (ua_len > 256 || has_crlf(ua_ptr, ua_len)) return false;
    if (etag_len > 512 || has_crlf(etag_ptr, etag_len)) return false;

    RookUpdateJob *job = (RookUpdateJob *)calloc(1, sizeof(RookUpdateJob));
    if (!job) return false;
    memcpy(job->url, url_ptr, url_len);
    job->url[url_len] = '\0';
    if (ua_len > 0) {
        memcpy(job->ua, ua_ptr, ua_len);
        job->ua[ua_len] = '\0';
    }
    if (etag_len > 0) {
        memcpy(job->etag, etag_ptr, etag_len);
        job->etag[etag_len] = '\0';
    }

    AcquireSRWLockExclusive(&g_update_lock);
    if (g_update_in_flight) {
        ReleaseSRWLockExclusive(&g_update_lock);
        free(job);
        return false;
    }
    g_update_in_flight = true;
    g_update_ready = false;
    free(g_update_buf);
    g_update_buf = NULL;
    g_update_len = 0;
    ReleaseSRWLockExclusive(&g_update_lock);

    HANDLE thread = (HANDLE)_beginthreadex(NULL, 0, update_worker, job, 0, NULL);
    if (!thread) {
        AcquireSRWLockExclusive(&g_update_lock);
        g_update_in_flight = false;
        ReleaseSRWLockExclusive(&g_update_lock);
        free(job);
        return false;
    }
    CloseHandle(thread);
    return true;
}

int64_t rook_update_poll(uint8_t *out, size_t capacity) {
    AcquireSRWLockExclusive(&g_update_lock);
    if (!g_update_ready) {
        ReleaseSRWLockExclusive(&g_update_lock);
        return 0;
    }
    int64_t result = -1;
    /* Zero means pending to Blood, never a completed response. */
    if (g_update_len > 0 && g_update_len <= capacity) {
        if (g_update_len > 0 && out && g_update_buf) {
            memcpy(out, g_update_buf, g_update_len);
        }
        result = (int64_t)g_update_len;
    }
    free(g_update_buf);
    g_update_buf = NULL;
    g_update_len = 0;
    g_update_ready = false;
    ReleaseSRWLockExclusive(&g_update_lock);
    return result;
}

bool rook_update_open_url(const uint8_t *url_ptr, size_t url_len) {
    if (!url_allowed(url_ptr, url_len, false)) return false;
    char u8[ROOK_UPDATE_URL_MAX + 1];
    memcpy(u8, url_ptr, url_len);
    u8[url_len] = '\0';
    wchar_t *wurl = utf8_to_wide(u8);
    if (!wurl) return false;
    HINSTANCE res = ShellExecuteW(NULL, L"open", wurl, NULL, NULL, SW_SHOWNORMAL);
    free(wurl);
    return (INT_PTR)res > 32;
}
