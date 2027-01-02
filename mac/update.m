#import <AppKit/AppKit.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

#define ROOK_UPDATE_URL_MAX 2048u
#define ROOK_UPDATE_BODY_MAX 65536u

static pthread_mutex_t g_update_mu = PTHREAD_MUTEX_INITIALIZER;
static bool g_update_in_flight = false;
static bool g_update_ready = false;
static uint8_t *g_update_buf = NULL;
static size_t g_update_len = 0;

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

static bool url_allowed(const uint8_t *s, size_t n, bool allow_loopback_env) {
    if (!s || n == 0 || n > ROOK_UPDATE_URL_MAX || has_ctl_or_space(s, n)) return false;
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

static void store_error(NSString *message) {
    NSString *clean = [message stringByReplacingOccurrencesOfString:@"\r" withString:@" "];
    clean = [clean stringByReplacingOccurrencesOfString:@"\n" withString:@" "];
    if (clean.length == 0) clean = @"network error";
    NSString *wire = [NSString stringWithFormat:@"ERR\n%@", clean];
    NSData *data = [wire dataUsingEncoding:NSUTF8StringEncoding];
    store_result((const uint8_t *)data.bytes, data.length);
}

bool rook_update_disabled(void) {
    @autoreleasepool {
        if (env_truthy("ROOK_DISABLE_UPDATES")) return true;
        return [NSUserDefaults.standardUserDefaults boolForKey:@"DisableUpdates"];
    }
}

bool rook_update_start(
    uint64_t host,
    const uint8_t *url_ptr, size_t url_len,
    const uint8_t *ua_ptr, size_t ua_len,
    const uint8_t *etag_ptr, size_t etag_len
) {
    (void)host;
    @autoreleasepool {
        if (!url_allowed(url_ptr, url_len, true)) return false;
        if (ua_len > 256 || has_crlf(ua_ptr, ua_len)) return false;
        if (etag_len > 512 || has_crlf(etag_ptr, etag_len)) return false;

        NSString *urlStr = [[NSString alloc] initWithBytes:url_ptr length:url_len encoding:NSUTF8StringEncoding];
        NSURL *url = urlStr ? [NSURL URLWithString:urlStr] : nil;
        if (!url) return false;
        NSString *uaStr = ua_len > 0
            ? [[NSString alloc] initWithBytes:ua_ptr length:ua_len encoding:NSUTF8StringEncoding]
            : @"Rook";
        NSString *etagStr = etag_len > 0
            ? [[NSString alloc] initWithBytes:etag_ptr length:etag_len encoding:NSUTF8StringEncoding]
            : nil;

        pthread_mutex_lock(&g_update_mu);
        if (g_update_in_flight) {
            pthread_mutex_unlock(&g_update_mu);
            return false;
        }
        g_update_in_flight = true;
        g_update_ready = false;
        free(g_update_buf);
        g_update_buf = NULL;
        g_update_len = 0;
        pthread_mutex_unlock(&g_update_mu);

        NSURLSessionConfiguration *cfg = [NSURLSessionConfiguration ephemeralSessionConfiguration];
        cfg.timeoutIntervalForRequest = 15.0;
        cfg.timeoutIntervalForResource = 20.0;
        cfg.URLCache = nil;
        cfg.HTTPCookieAcceptPolicy = NSHTTPCookieAcceptPolicyNever;

        NSURLSession *session = [NSURLSession sessionWithConfiguration:cfg];
        NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url
            cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:15.0];
        req.HTTPMethod = @"GET";
        [req setValue:@"application/json" forHTTPHeaderField:@"Accept"];
        if (uaStr.length > 0) [req setValue:uaStr forHTTPHeaderField:@"User-Agent"];
        if (etagStr.length > 0) [req setValue:etagStr forHTTPHeaderField:@"If-None-Match"];

        NSURLSessionDataTask *task = [session dataTaskWithRequest:req
            completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
                @autoreleasepool {
                    if (error) {
                        store_error(error.localizedDescription ?: @"network error");
                    } else if (![response isKindOfClass:[NSHTTPURLResponse class]]) {
                        store_error(@"unexpected response");
                    } else {
                        NSHTTPURLResponse *http = (NSHTTPURLResponse *)response;
                        NSInteger code = http.statusCode;
                        if (code == 304) {
                            const char *msg = "304\n";
                            store_result((const uint8_t *)msg, 4);
                        } else if (code == 200) {
                            if (data.length > ROOK_UPDATE_BODY_MAX) {
                                store_error(@"manifest exceeds size limit");
                            } else {
                                NSString *respEtag = [http valueForHTTPHeaderField:@"ETag"] ?: @"";
                                respEtag = [respEtag stringByReplacingOccurrencesOfString:@"\r" withString:@""];
                                respEtag = [respEtag stringByReplacingOccurrencesOfString:@"\n" withString:@""];
                                NSString *prefix = [NSString stringWithFormat:@"200\n%@\n", respEtag];
                                NSData *prefixData = [prefix dataUsingEncoding:NSUTF8StringEncoding];
                                NSMutableData *wire = [NSMutableData dataWithCapacity:prefixData.length + data.length];
                                [wire appendData:prefixData];
                                if (data.length > 0) [wire appendData:data];
                                store_result((const uint8_t *)wire.bytes, wire.length);
                            }
                        } else {
                            store_error([NSString stringWithFormat:@"HTTP %ld", (long)code]);
                        }
                    }
                    [session finishTasksAndInvalidate];
                }
            }];
        [task resume];
        return true;
    }
}

int64_t rook_update_poll(uint8_t *out, size_t capacity) {
    pthread_mutex_lock(&g_update_mu);
    if (!g_update_ready) {
        pthread_mutex_unlock(&g_update_mu);
        return 0;
    }
    int64_t result = -1;
    // Zero is reserved for pending polls, including after a result is consumed.
    if (g_update_len > 0 && g_update_len <= capacity) {
        if (out && g_update_buf) {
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
    @autoreleasepool {
        if (!url_allowed(url_ptr, url_len, false)) return false;
        NSString *urlStr = [[NSString alloc] initWithBytes:url_ptr length:url_len encoding:NSUTF8StringEncoding];
        NSURL *url = urlStr ? [NSURL URLWithString:urlStr] : nil;
        if (!url) return false;
        return [NSWorkspace.sharedWorkspace openURL:url];
    }
}
