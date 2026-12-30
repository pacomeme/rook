#import <AppKit/AppKit.h>

void rook_feedback(const uint8_t *wav, size_t length, bool human) {
    if (human) {
        [NSHapticFeedbackManager.defaultPerformer
            performFeedbackPattern:NSHapticFeedbackPatternAlignment
                   performanceTime:NSHapticFeedbackPerformanceTimeNow];
    }

    // Retain the current sound through asynchronous playback on the UI thread.
    static NSSound *current;
    [current stop];
#if !__has_feature(objc_arc)
    [current release];
#endif
    NSData *data = [NSData dataWithBytes:wav length:length];
    current = [[NSSound alloc] initWithData:data];
    (void)[current play];
}
