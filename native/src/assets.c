#include "assets.h"
#include <gio/gio.h>
#include <string.h>

/* The generated resources.c embeds a GResource bundle in the ELF
   .gresource section, which gio registers automatically at startup. */
void assets_init_resources(void) {
}

static const char *mime_for(const char *path) {
  if (g_str_has_suffix(path, ".html")) return "text/html";
  if (g_str_has_suffix(path, ".css")) return "text/css";
  if (g_str_has_suffix(path, ".js")) return "text/javascript";
  if (g_str_has_suffix(path, ".jpg") || g_str_has_suffix(path, ".jpeg")) return "image/jpeg";
  if (g_str_has_suffix(path, ".png")) return "image/png";
  if (g_str_has_suffix(path, ".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

static const char *g_publishers_dir;

static void scheme_handler(WebKitURISchemeRequest *request, gpointer user_data) {
  (void)user_data;
  const char *uri = webkit_uri_scheme_request_get_uri(request);
  char *path = NULL;
  /* app://localhost/<path> -> resource /app/<path>, "/" -> /app/index.html */
  const char *scheme_end = strstr(uri, "://");
  const char *slash = scheme_end ? strchr(scheme_end + 3, '/') : NULL;
  const char *rel = slash ? slash + 1 : "";
  if (!*rel) rel = "index.html";
  path = g_strdup_printf("/app/%s", rel);

  /* Runtime publisher icons live on disk next to the DB and win over bundled. */
  if (g_publishers_dir && g_str_has_prefix(path, "/app/assets/publishers/")) {
    const char *base = strrchr(path, '/') + 1;
    char *disk = g_build_filename(g_publishers_dir, base, NULL);
    if (g_file_test(disk, G_FILE_TEST_EXISTS)) {
      char *contents = NULL; gsize len = 0; GError *ferr = NULL;
      if (g_file_get_contents(disk, &contents, &len, &ferr)) {
        GBytes *b = g_bytes_new(contents, len);
        GInputStream *st = g_memory_input_stream_new_from_bytes(b);
        webkit_uri_scheme_request_finish(request, st, len, "image/png");
        g_object_unref(st); g_bytes_unref(b); g_free(contents); g_free(disk); g_free(path);
        return;
      }
      g_clear_error(&ferr);
    }
    g_free(disk);
  }

  GError *err = NULL;
  GBytes *bytes = g_resources_lookup_data(path, G_RESOURCE_LOOKUP_FLAGS_NONE, &err);
  if (!bytes) {
    /* 404 via empty stream with octet-stream; log for debugging */
    g_printerr("assets: not found %s (%s)\n", path, err ? err->message : "?");
    g_clear_error(&err);
    GInputStream *empty = g_memory_input_stream_new_from_bytes(g_bytes_new("", 0));
    webkit_uri_scheme_request_finish(request, empty, -1, "text/plain");
    g_object_unref(empty);
    g_free(path);
    return;
  }
  if (g_getenv("RM_DEBUG")) g_printerr("assets: %s -> %s (%lu bytes)\n", uri, path, (unsigned long)g_bytes_get_size(bytes));
  GInputStream *stream = g_memory_input_stream_new_from_bytes(bytes);
  webkit_uri_scheme_request_finish(request, stream, g_bytes_get_size(bytes), mime_for(rel));
  g_object_unref(stream);
  g_bytes_unref(bytes);
  g_free(path);
}

void assets_register_scheme(WebKitWebView *view, const char *publishers_dir) {
  g_publishers_dir = publishers_dir;
  WebKitWebContext *ctx = webkit_web_view_get_context(view);
  webkit_web_context_register_uri_scheme(ctx, "app", scheme_handler, NULL, NULL);
}
