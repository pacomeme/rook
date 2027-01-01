#import <AppKit/AppKit.h>
#import <AVFoundation/AVFoundation.h>
#include <dispatch/dispatch.h>
#include <stdatomic.h>

void rook_feedback(const uint8_t *wav, size_t length, bool human) {
    if (human) {
        [NSHapticFeedbackManager.defaultPerformer
            performFeedbackPattern:NSHapticFeedbackPatternAlignment
                   performanceTime:NSHapticFeedbackPerformanceTimeNow];
    }

    // Opening the audio device can block. Drop a cue if playback setup is
    // still busy so rapid moves don't leave a backlog of late sounds.
    static atomic_flag busy = ATOMIC_FLAG_INIT;
    if (atomic_flag_test_and_set(&busy)) return;

    static dispatch_queue_t audio;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        audio = dispatch_queue_create("rook.feedback", DISPATCH_QUEUE_SERIAL);
    });

    // Blood only lends the WAV for this call. Copy it before dispatching.
    NSData *data = [NSData dataWithBytes:wav length:length];
    dispatch_async(audio, ^{
        static AVAudioPlayer *current;
        [current stop];
        current = [[AVAudioPlayer alloc] initWithData:data error:NULL];
        (void)[current play];
        atomic_flag_clear(&busy);
    });
}
