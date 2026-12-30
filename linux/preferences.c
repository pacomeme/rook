#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include <gio/gio.h>

void rook_prepare(void) {}
void rook_install_menu(uint64_t host) { (void)host; }

bool rook_light(void) {
    GSettingsSchemaSource *source = g_settings_schema_source_get_default();
    if (!source) return false;
    GSettingsSchema *schema = g_settings_schema_source_lookup(
        source, "org.gnome.desktop.interface", TRUE);
    if (!schema) return false;
    bool light = false;
    if (g_settings_schema_has_key(schema, "color-scheme")) {
        GSettings *settings = g_settings_new_full(schema, NULL, NULL);
        gchar *scheme = g_settings_get_string(settings, "color-scheme");
        light = strcmp(scheme, "prefer-dark") != 0;
        g_free(scheme);
        g_object_unref(settings);
    }
    g_settings_schema_unref(schema);
    return light;
}

bool rook_window(void) {
    gchar *executable = g_file_read_link("/proc/self/exe", NULL);
    if (!executable) return false;
    gchar *args[] = {executable, "--new-window", NULL};
    bool launched = g_spawn_async(NULL, args, NULL, G_SPAWN_DEFAULT, NULL, NULL, NULL, NULL);
    g_free(executable);
    return launched;
}

// Use the installed desktop picker without introducing a GTK or Qt link dependency.
int64_t rook_path(uint32_t mode, uint8_t *out, size_t capacity) {
    if (!mode) return 0;
    bool save = mode == 2;
    gchar *picker = g_find_program_in_path("zenity");
    GSubprocess *panel;
    if (picker) {
        panel = g_subprocess_new(G_SUBPROCESS_FLAGS_STDOUT_PIPE, NULL, picker,
            "--file-selection", "--file-filter=PGN | *.pgn *.PGN",
            save ? "--save" : NULL, "--filename=Game.pgn", "--confirm-overwrite", NULL);
    } else {
        picker = g_find_program_in_path("kdialog");
        if (!picker) return -1;
        panel = g_subprocess_new(G_SUBPROCESS_FLAGS_STDOUT_PIPE, NULL, picker,
            save ? "--getsavefilename" : "--getopenfilename", save ? "Game.pgn" : ".",
            "*.pgn *.PGN|Portable Game Notation", NULL);
    }
    g_free(picker);
    if (!panel) return -1;
    gchar *path = NULL;
    int64_t result = -1;
    if (g_subprocess_communicate_utf8(panel, NULL, NULL, &path, NULL, NULL)
        && g_subprocess_get_if_exited(panel)) {
        int status = g_subprocess_get_exit_status(panel);
        if (status == 1) result = 0;
        if (!status && path) {
            size_t n = strlen(path);
            if (n && path[n - 1] == '\n') --n;
            if (n && n <= capacity) {
                memcpy(out, path, n);
                result = (int64_t)n;
            }
        }
    }
    g_free(path);
    g_object_unref(panel);
    return result;
}

bool rook_reduce_motion(void) {
    GSettingsSchemaSource *source = g_settings_schema_source_get_default();
    if (!source) return false;

    // Non-GNOME desktops need not install this schema.
    GSettingsSchema *schema = g_settings_schema_source_lookup(
        source, "org.gnome.desktop.interface", TRUE);
    if (!schema) return false;

    bool reduced = false;
    if (g_settings_schema_has_key(schema, "enable-animations")) {
        GSettings *settings = g_settings_new_full(schema, NULL, NULL);
        reduced = !g_settings_get_boolean(settings, "enable-animations");
        g_object_unref(settings);
    }
    g_settings_schema_unref(schema);
    return reduced;
}
