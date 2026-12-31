#import <AppKit/AppKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

// Blood UI 0.0.26 exposes motion policy but no desktop preference getter.
bool rook_reduce_motion(void) {
    return NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
}

// Blood UI's native event loop consumes key events before NSWindow dispatch.
extern uint64_t blood_ui_post_event(uint64_t, uint64_t, uint64_t, int64_t, int64_t);
static uint64_t rook_host;
static NSString *launch_path;
static bool startup = true;
static NSMenu *edit_menu;
static NSMenu *chess_edit;
static NSMenuItem *edit_item;

static bool launch_board(NSString *argument) {
    return [NSTask launchedTaskWithExecutableURL:NSBundle.mainBundle.executableURL
        arguments:@[argument] error:nil terminationHandler:nil] != nil;
}

bool rook_window(void) {
    @autoreleasepool { return launch_board(@"--new-window"); }
}

bool rook_light(void) {
    NSAppearance *appearance = NSApplication.sharedApplication.effectiveAppearance;
    return [[appearance bestMatchFromAppearancesWithNames:@[NSAppearanceNameAqua,
        NSAppearanceNameDarkAqua]] isEqualToString:NSAppearanceNameAqua];
}

@interface RookMenuTarget : NSObject
- (void)command:(NSMenuItem *)item;
@end

@implementation RookMenuTarget
- (void)command:(NSMenuItem *)item {
    // AppKit can clear or remap key equivalents. Keep the command independent
    // of the displayed shortcut, including when selected with the pointer.
    if (!blood_ui_post_event(rook_host, 7, item.tag >> 8, item.tag & 255, 0)) NSBeep();
}

- (BOOL)validateMenuItem:(NSMenuItem *)item {
    return NSApp.modalWindow == nil;
}

// Register before finishLaunching delivers Finder's initial open-documents event.
- (void)willLaunch:(NSNotification *)notification {
    [NSAppleEventManager.sharedAppleEventManager setEventHandler:self
        andSelector:@selector(openDocuments:reply:) forEventClass:kCoreEventClass
        andEventID:kAEOpenDocuments];
}

- (void)openDocuments:(NSAppleEventDescriptor *)event reply:(NSAppleEventDescriptor *)reply {
    NSAppleEventDescriptor *files = [event paramDescriptorForKeyword:keyDirectObject];
    for (NSInteger i = 1; i <= files.numberOfItems; ++i) {
        NSURL *url = [[files descriptorAtIndex:i] coerceToDescriptorType:typeFileURL].fileURLValue;
        if (!url.isFileURL || ![url.pathExtension.lowercaseString isEqualToString:@"pgn"]) {
            NSBeep();
            continue;
        }
        if (startup && !launch_path) launch_path = [url.path copy];
        else if (!launch_board(url.path)) {
            NSAlert *alert = [[NSAlert alloc] init];
            alert.messageText = @"Couldn’t open another Rook window.";
            [alert runModal];
        }
    }
}
@end

static RookMenuTarget *rook_menu_target;

void rook_prepare(void) {
    rook_menu_target = [[RookMenuTarget alloc] init];
    [NSNotificationCenter.defaultCenter addObserver:rook_menu_target
        selector:@selector(willLaunch:) name:NSApplicationWillFinishLaunchingNotification object:nil];
}

int64_t rook_path(uint32_t mode, uint8_t *out, size_t capacity) {
    @autoreleasepool {
        NSString *path;
        if (mode == 0) {
            // LaunchServices can deliver odoc only once AppKit pumps its first
            // event. Leave all keyboard and mouse events for Blood's own loop.
            [NSApp nextEventMatchingMask:0 untilDate:NSDate.distantPast
                inMode:NSDefaultRunLoopMode dequeue:NO];
            startup = false;
            path = launch_path;
            launch_path = nil;
        } else {
            NSSavePanel *panel = mode == 1 ? NSOpenPanel.openPanel : NSSavePanel.savePanel;
            panel.allowedContentTypes = @[[UTType typeWithFilenameExtension:@"pgn"]];
            panel.title = mode == 1 ? @"Open PGN" : @"Export PGN";
            if (mode == 2) panel.nameFieldStringValue = @"Game.pgn";
            // Let the panel's name field receive the standard text-edit commands.
            if (edit_item) edit_item.submenu = edit_menu;
            NSModalResponse response = [panel runModal];
            if (edit_item) edit_item.submenu = chess_edit;
            if (response != NSModalResponseOK) return 0;
            path = panel.URL.path;
            if (!path) return -1;
        }
        if (!path) return 0;
        const char *bytes = path.fileSystemRepresentation;
        if (!bytes) return -1;
        size_t n = strlen(bytes);
        if (n > capacity) return -1;
        memcpy(out, bytes, n);
        return (int64_t)n;
    }
}

static void rook_menu_item(NSMenu *menu, NSString *title, NSString *key,
                           NSEventModifierFlags modifiers) {
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:title
        action:@selector(command:) keyEquivalent:key];
    item.keyEquivalentModifierMask = modifiers;
    NSInteger mods = (modifiers & NSEventModifierFlagCommand ? 1 : 0)
                   | (modifiers & NSEventModifierFlagShift ? 2 : 0);
    item.tag = (mods << 8) | [key.lowercaseString characterAtIndex:0];
    item.target = rook_menu_target;
    [menu addItem:item];
}

void rook_install_menu(uint64_t host) {
    rook_host = host;
    NSMenu *bar = NSApp.mainMenu;
    NSMenu *app = [bar itemAtIndex:0].submenu;
    NSMenuItem *settings = [app insertItemWithTitle:@"Settings…" action:@selector(command:)
        keyEquivalent:@"," atIndex:0];
    settings.target = rook_menu_target;
    settings.tag = (1 << 8) | ',';
    NSMenuItem *updates = [app insertItemWithTitle:@"Check for Updates…" action:@selector(command:)
        keyEquivalent:@"" atIndex:1];
    updates.target = rook_menu_target;
    updates.tag = (1 << 8) | 'u';
    [app insertItem:NSMenuItem.separatorItem atIndex:2];

    NSMenuItem *gameItem = [[NSMenuItem alloc] initWithTitle:@"Game" action:nil keyEquivalent:@""];
    NSMenu *game = [[NSMenu alloc] initWithTitle:@"Game"];
    rook_menu_item(game, @"New Game", @"n", NSEventModifierFlagCommand);
    rook_menu_item(game, @"New Window", @"N", NSEventModifierFlagCommand | NSEventModifierFlagShift);
    [game addItem:NSMenuItem.separatorItem];
    rook_menu_item(game, @"Open PGN…", @"o", NSEventModifierFlagCommand);
    rook_menu_item(game, @"Export PGN…", @"s", NSEventModifierFlagCommand);
    gameItem.submenu = game;
    [bar insertItem:gameItem atIndex:1];

    NSMenu *view = nil;
    for (NSMenuItem *item in bar.itemArray) {
        if ([item.submenu.title isEqualToString:@"View"]) view = item.submenu;
        if ([item.submenu.title isEqualToString:@"Edit"]) edit_item = item;
    }
    if (!edit_item) edit_item = [bar insertItemWithTitle:@"Edit" action:nil keyEquivalent:@"" atIndex:2];
    edit_menu = edit_item.submenu;
    chess_edit = [[NSMenu alloc] initWithTitle:@"Edit"];
    edit_item.submenu = chess_edit;
    rook_menu_item(chess_edit, @"Undo", @"z", NSEventModifierFlagCommand);
    [chess_edit addItem:NSMenuItem.separatorItem];
    rook_menu_item(chess_edit, @"Copy FEN", @"c", NSEventModifierFlagCommand);
    rook_menu_item(chess_edit, @"Paste FEN", @"v", NSEventModifierFlagCommand);
    if (!view) {
        view = [[NSMenu alloc] initWithTitle:@"Board"];
        NSMenuItem *board = [bar insertItemWithTitle:@"Board" action:nil keyEquivalent:@"" atIndex:2];
        board.submenu = view;
    }
    [view addItem:NSMenuItem.separatorItem];
    rook_menu_item(view, @"Flip Board", @"f", 0);
    rook_menu_item(view, @"Moves", @"r", 0);
    rook_menu_item(view, @"History", @"g", 0);
    rook_menu_item(view, @"Hint", @"h", 0);
    rook_menu_item(view, @"Turning Point", @"a", 0);
    rook_menu_item(view, @"Practice from Here", @"P", NSEventModifierFlagShift);
    rook_menu_item(view, @"More", @"m", 0);
    rook_menu_item(view, @"Options", @"p", 0);
    NSApp.mainWindow.appearance = nil;
}
