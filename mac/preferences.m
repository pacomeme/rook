#import <AppKit/AppKit.h>

// Blood UI 0.0.26 exposes motion policy but no desktop preference getter.
bool rook_reduce_motion(void) {
    return NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
}
