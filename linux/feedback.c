#include <dlfcn.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdint.h>
#include <string.h>

// One in-flight contact at most. A slow or unavailable sound server must
// never stall the UI or queue sounds for moves that have already finished.
static atomic_flag busy = ATOMIC_FLAG_INIT;
static uint8_t samples[4320 * 2];
static size_t size;

// Optional PulseAudio simple API (also provided by PipeWire's Pulse server).
// Use its stable C ABI so headless builds need no audio development package.
typedef struct pa_simple pa_simple;
typedef struct { int format; uint32_t rate; uint8_t channels; } SampleSpec;
enum { PLAYBACK = 1, S16LE = 3 };

static void *play(void *unused) {
    (void)unused;
    void *lib = dlopen("libpulse-simple.so.0", RTLD_NOW | RTLD_LOCAL);
    if (lib) {
        pa_simple *(*open_stream)(const char *, const char *, int, const char *,
            const char *, const SampleSpec *, const void *, const void *, int *) =
            dlsym(lib, "pa_simple_new");
        int (*write_stream)(pa_simple *, const void *, size_t, int *) =
            dlsym(lib, "pa_simple_write");
        int (*drain)(pa_simple *, int *) = dlsym(lib, "pa_simple_drain");
        void (*close_stream)(pa_simple *) = dlsym(lib, "pa_simple_free");
        if (open_stream && write_stream && drain && close_stream) {
            const SampleSpec spec = { S16LE, 24000, 1 };
            pa_simple *stream = open_stream(NULL, "Rook", PLAYBACK, NULL,
                "Chess move", &spec, NULL, NULL, NULL);
            if (stream) {
                if (write_stream(stream, samples, size, NULL) == 0)
                    (void)drain(stream, NULL);
                close_stream(stream);
            }
        }
        dlclose(lib);
    }
    atomic_flag_clear(&busy);
    return NULL;
}

void rook_feedback(const uint8_t *wav, size_t length, bool human) {
    (void)human;
    const size_t header = 44;
    if (length <= header || length - header > sizeof samples) return;
    if (atomic_flag_test_and_set(&busy)) return;
    size = length - header;
    memcpy(samples, wav + header, size);
    pthread_t thread;
    if (pthread_create(&thread, NULL, play, NULL) == 0)
        (void)pthread_detach(thread);
    else
        atomic_flag_clear(&busy);
}
