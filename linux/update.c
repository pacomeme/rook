#include <gio/gio.h>
#include <glib.h>
#include <glib/gstdio.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>

#define ROOK_UPDATE_URL_MAX 2048u
#define ROOK_UPDATE_BODY_MAX 65536u

static pthread_mutex_t g_update_mu = PTHREAD_MUTEX_INITIALIZER;
static bool g_update_in_flight = false;
static bool g_update_ready = false;
static uint8_t *g_update_buf = NULL;
static size_t g_update_len = 0;

typedef struct {
    char url[ROOK_UPDATE_URL_MAX + 1];
    char ua[257];
    char etag[513];
    bool allow_http;
} RookLinuxUpdateJob;

static bool env_truthy(const char *name) {
    const char *v = getenv(name);
    if (!v || !v[0]) return false;
    return strcmp(v, "0") != 0 && strcasecmp(v, "false") != 0 && strcasecmp(v, "no") != 0;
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

static bool url_allowed(const uint8_t *s, size_t n, bool allow_loopback_env, bool *out_http) {
    if (out_http) *out_http = false;
    if (!s || n == 0 || n > ROOK_UPDATE_URL_MAX || s[0] == '-' || has_ctl_or_space(s, n)) return false;
    if (n > 8 && memcmp(s, "https://", 8) == 0) return true;
    if (allow_loopback_env) {
        const char *ov = getenv("ROOK_UPDATE_URL");
        if (ov && (strncmp(ov, "http://127.0.0.1:", 17) == 0 ||
                   strncmp(ov, "http://127.0.0.1/", 17) == 0 ||
                   strncmp(ov, "http://localhost:", 17) == 0 ||
                   strncmp(ov, "http://localhost/", 17) == 0)) {
            if ((n > 17 && memcmp(s, "http://127.0.0.1:", 17) == 0) ||
                (n > 17 && memcmp(s, "http://127.0.0.1/", 17) == 0) ||
                (n > 17 && memcmp(s, "http://localhost:", 17) == 0) ||
                (n > 17 && memcmp(s, "http://localhost/", 17) == 0)) {
                if (out_http) *out_http = true;
                return true;
            }
        }
    }
    return false;
}

static void store_result(const uint8_t *bytes, size_t len) {
    uint8_t *copy = NULL;
    if (len > 0) {
        copy = (uint8_t *)malloc(len);
        if (copy) memcpy(copy, bytes, len);
        else len = 0;
    }
    pthread_mutex_lock(&g_update_mu);
    free(g_update_buf);
    g_update_buf = copy;
    g_update_len = len;
    g_update_ready = true;
    g_update_in_flight = false;
    pthread_mutex_unlock(&g_update_mu);
}

static void store_error(const char *msg) {
    char buf[256];
    int n = snprintf(buf, sizeof(buf), "ERR\n%s", (msg && msg[0]) ? msg : "network error");
    if (n < 0) n = 0;
    if ((size_t)n >= sizeof(buf)) n = (int)sizeof(buf) - 1;
    store_result((const uint8_t *)buf, (size_t)n);
}

static void *update_worker(void *arg) {
    RookLinuxUpdateJob *job = (RookLinuxUpdateJob *)arg;
    gchar *curl = g_find_program_in_path("curl");
    if (!curl) {
        store_error("curl is required to check for updates");
        free(job);
        return NULL;
    }
    gchar *dir = g_dir_make_tmp("rook-update-XXXXXX", NULL);
    if (!dir) {
        g_free(curl);
        store_error("could not create temporary directory");
        free(job);
        return NULL;
    }
    (void)g_chmod(dir, 0700);
    gchar *hdr_path = g_build_filename(dir, "headers", NULL);
    gchar *body_path = g_build_filename(dir, "body", NULL);

    gchar *etag_hdr = job->etag[0] ? g_strdup_printf("If-None-Match: %s", job->etag) : NULL;
    const gchar *argv[28];
    int k = 0;
    argv[k++] = curl;
    argv[k++] = "--silent";
    argv[k++] = "--show-error";
    argv[k++] = "--location";
    argv[k++] = "--max-redirs";
    argv[k++] = "5";
    argv[k++] = "--max-time";
    argv[k++] = "15";
    argv[k++] = "--max-filesize";
    argv[k++] = "65536";
    argv[k++] = "--proto";
    argv[k++] = job->allow_http ? "=http,https" : "=https";
    argv[k++] = "-A";
    argv[k++] = job->ua[0] ? job->ua : "Rook";
    argv[k++] = "-H";
    argv[k++] = "Accept: application/json";
    if (etag_hdr) {
        argv[k++] = "-H";
        argv[k++] = etag_hdr;
    }
    argv[k++] = "-D";
    argv[k++] = hdr_path;
    argv[k++] = "-o";
    argv[k++] = body_path;
    argv[k++] = "--";
    argv[k++] = job->url;
    argv[k] = NULL;

    GSubprocess *proc = g_subprocess_newv(argv, G_SUBPROCESS_FLAGS_STDERR_PIPE, NULL);
    gchar *stderr_buf = NULL;
    bool ran = proc && g_subprocess_communicate_utf8(proc, NULL, NULL, NULL, &stderr_buf, NULL);
    int exit_code = (ran && g_subprocess_get_if_exited(proc)) ? g_subprocess_get_exit_status(proc) : -1;
    if (proc) g_object_unref(proc);

    int http_status = 0;
    char resp_etag[512] = {0};
    FILE *hf = fopen(hdr_path, "r");
    if (hf) {
        char line[1024];
        while (fgets(line, sizeof(line), hf)) {
            size_t ll = strlen(line);
            while (ll > 0 && (line[ll - 1] == '\n' || line[ll - 1] == '\r')) line[--ll] = '\0';
            if (strncmp(line, "HTTP/", 5) == 0) {
                const char *sp = strchr(line, ' ');
                if (sp) {
                    http_status = atoi(sp + 1);
                    resp_etag[0] = '\0';
                }
            } else if (strncasecmp(line, "etag:", 5) == 0) {
                const char *v = line + 5;
                while (*v == ' ' || *v == '\t') v++;
                snprintf(resp_etag, sizeof(resp_etag), "%s", v);
            }
        }
        fclose(hf);
    }

    if (exit_code != 0 && http_status < 400) {
        if (exit_code == 63) store_error("manifest exceeds size limit");
        else if (stderr_buf && stderr_buf[0]) store_error(stderr_buf);
        else store_error("network error");
    } else if (http_status == 304) {
        store_result((const uint8_t *)"304\n", 4);
    } else if (http_status == 200) {
        gchar *contents = NULL;
        gsize body_len = 0;
        if (!g_file_get_contents(body_path, &contents, &body_len, NULL)) {
            store_error("could not read response");
        } else if (body_len > ROOK_UPDATE_BODY_MAX) {
            store_error("manifest exceeds size limit");
        } else {
            size_t prefix_len = strlen(resp_etag) + 5;
            uint8_t *wire = (uint8_t *)malloc(prefix_len + body_len + 1);
            if (!wire) {
                store_error("out of memory");
            } else {
                int w = snprintf((char *)wire, prefix_len + 1, "200\n%s\n", resp_etag);
                if (w > 0) {
                    if (body_len > 0) memcpy(wire + (size_t)w, contents, body_len);
                    store_result(wire, (size_t)w + body_len);
                } else {
                    store_error("format error");
                }
                free(wire);
            }
        }
        g_free(contents);
    } else if (http_status > 0) {
        char msg[64];
        snprintf(msg, sizeof(msg), "HTTP %d", http_status);
        store_error(msg);
    } else {
        store_error("network error");
    }

    g_free(stderr_buf);
    g_free(etag_hdr);
    (void)g_unlink(hdr_path);
    (void)g_unlink(body_path);
    (void)g_rmdir(dir);
    g_free(hdr_path);
    g_free(body_path);
    g_free(dir);
    g_free(curl);
    free(job);
    return NULL;
}

bool rook_update_disabled(void) {
    return env_truthy("ROOK_DISABLE_UPDATES");
}

bool rook_update_start(
    uint64_t host,
    const uint8_t *url_ptr, size_t url_len,
    const uint8_t *ua_ptr, size_t ua_len,
    const uint8_t *etag_ptr, size_t etag_len
) {
    (void)host;
    bool allow_http = false;
    if (!url_allowed(url_ptr, url_len, true, &allow_http)) return false;
    if (ua_len > 256 || has_crlf(ua_ptr, ua_len)) return false;
    if (etag_len > 512 || has_crlf(etag_ptr, etag_len)) return false;

    RookLinuxUpdateJob *job = (RookLinuxUpdateJob *)calloc(1, sizeof(RookLinuxUpdateJob));
    if (!job) return false;
    job->allow_http = allow_http;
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

    pthread_mutex_lock(&g_update_mu);
    if (g_update_in_flight) {
        pthread_mutex_unlock(&g_update_mu);
        free(job);
        return false;
    }
    g_update_in_flight = true;
    g_update_ready = false;
    free(g_update_buf);
    g_update_buf = NULL;
    g_update_len = 0;
    pthread_mutex_unlock(&g_update_mu);

    pthread_t th;
    if (pthread_create(&th, NULL, update_worker, job) != 0) {
        pthread_mutex_lock(&g_update_mu);
        g_update_in_flight = false;
        pthread_mutex_unlock(&g_update_mu);
        free(job);
        return false;
    }
    pthread_detach(th);
    return true;
}

int64_t rook_update_poll(uint8_t *out, size_t capacity) {
    pthread_mutex_lock(&g_update_mu);
    if (!g_update_ready) {
        pthread_mutex_unlock(&g_update_mu);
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
    pthread_mutex_unlock(&g_update_mu);
    return result;
}

bool rook_update_open_url(const uint8_t *url_ptr, size_t url_len) {
    if (!url_allowed(url_ptr, url_len, false, NULL)) return false;
    char u8[ROOK_UPDATE_URL_MAX + 1];
    memcpy(u8, url_ptr, url_len);
    u8[url_len] = '\0';
    if (g_app_info_launch_default_for_uri(u8, NULL, NULL)) return true;
    gchar *opener = g_find_program_in_path("xdg-open");
    if (!opener) return false;
    gchar *args[] = { opener, u8, NULL };
    bool ok = g_spawn_async(NULL, args, NULL, G_SPAWN_DEFAULT, NULL, NULL, NULL, NULL);
    g_free(opener);
    return ok;
}
