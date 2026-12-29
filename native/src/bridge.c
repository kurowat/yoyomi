#include "bridge.h"
#include "series.h"
#include "lookup.h"
#include "dataio.h"
#include "jsonutil.h"
#include <string.h>
#include <libsoup/soup.h>

static Db *g_db;
static WebKitWebView *g_view;

/* ---- file dialogs (export/import) ---- */

static char *run_file_dialog(GtkWindow *parent, gboolean save_mode) {
  GtkFileChooserNative *dlg = gtk_file_chooser_native_new(
      save_mode ? "Export database" : "Import database", parent,
      save_mode ? GTK_FILE_CHOOSER_ACTION_SAVE : GTK_FILE_CHOOSER_ACTION_OPEN,
      save_mode ? "Export" : "Import", save_mode ? "Cancel" : "Cancel");
  char *result = NULL;
  if (gtk_native_dialog_run(GTK_NATIVE_DIALOG(dlg)) == GTK_RESPONSE_ACCEPT) {
    GFile *f = gtk_file_chooser_get_file(GTK_FILE_CHOOSER(dlg));
    if (f) result = g_file_get_path(f);
    g_clear_object(&f);
  }
  g_object_unref(dlg);
  return result;
}

static GtkWindow *toplevel(void) {
  GtkWidget *w = gtk_widget_get_ancestor(GTK_WIDGET(g_view), GTK_TYPE_WINDOW);
  return GTK_WINDOW(w);
}

/* Fetch a site icon via Google's favicon service by domain; save into the
   data-dir publishers assets as <base>.png. Returns {icon: "<base>.png"}. */
static JsonNode *fetch_icon(JsonObject *params, char **err) {
  const char *raw = ju_get_string(params, "url", "");
  const char *base_in = ju_get_string(params, "base", "");
  char *with_scheme = g_str_has_prefix(raw, "http") ? g_strdup(raw) : g_strdup_printf("https://%s", raw);
  GUri *uri = g_uri_parse(with_scheme, G_URI_FLAGS_NONE, NULL);
  const char *host = uri ? g_uri_get_host(uri) : NULL;
  char *domain = host ? g_strdup(host) : NULL;
  if (uri) g_uri_unref(uri);
  g_free(with_scheme);
  if (!domain || !*domain) { *err = g_strdup("invalid url"); g_free(domain); return NULL; }

  GString *base = g_string_new("");
  for (const char *p = base_in; *p; p++)
    if (g_ascii_isalnum(*p) || *p == '-' || *p == '_') g_string_append_c(base, *p);
  if (base->len == 0) {
    for (const char *p = domain; *p; p++)
      g_string_append_c(base, (*p == '.') ? '-' : g_ascii_tolower(*p));
  }
  char *file = g_strdup_printf("%s.png", base->str);
  g_string_free(base, TRUE);

  char *fav = g_strdup_printf("https://www.google.com/s2/favicons?domain=%s&sz=128", domain);
  SoupSession *session = soup_session_new();
  SoupMessage *msg = soup_message_new("GET", fav);
  GError *herr = NULL;
  GInputStream *in = soup_session_send(session, msg, NULL, &herr);
  guint status = soup_message_get_status(msg);
  const char *ctype = soup_message_headers_get_content_type(soup_message_get_response_headers(msg), NULL);
  /* ctype points into msg's headers — evaluate before msg is unref'd below. */
  gboolean ctype_ok = ctype && strncmp(ctype, "image/", 6) == 0;
  GBytes *bytes = NULL;
  if (in) {
    GString *buf = g_string_new(NULL);
    char chunk[8192];
    gssize n;
    while ((n = g_input_stream_read(in, chunk, sizeof(chunk), NULL, &herr)) > 0)
      g_string_append_len(buf, chunk, n);
    g_object_unref(in);
    if (!herr) bytes = g_bytes_new(buf->str, buf->len);
    g_string_free(buf, TRUE);
  }
  g_object_unref(msg);
  g_object_unref(session);
  g_free(fav); g_free(domain);
  if (!bytes || status != 200 || !ctype_ok || g_bytes_get_size(bytes) < 100) {
    if (bytes) g_bytes_unref(bytes);
    g_clear_error(&herr);
    *err = g_strdup("no icon found");
    g_free(file);
    return NULL;
  }
  g_mkdir_with_parents(db_assets_dir(g_db), 0755);
  char *dst = g_build_filename(db_assets_dir(g_db), file, NULL);
  gboolean ok = g_file_set_contents(dst, g_bytes_get_data(bytes, NULL), g_bytes_get_size(bytes), NULL);
  g_bytes_unref(bytes); g_free(dst);
  if (!ok) { *err = g_strdup("cannot write icon file"); g_free(file); return NULL; }
  JsonObject *o = json_object_new();
  json_object_set_string_member(o, "icon", file);
  g_free(file);
  JsonNode *n = json_node_new(JSON_NODE_OBJECT);
  json_node_take_object(n, o);
  return n;
}

/* Open an http(s) URL in the system default browser. */
static JsonNode *open_external_url(JsonObject *params, char **err) {
  const char *url = ju_get_string(params, "url", "");
  const char *host = NULL;
  if (g_ascii_strncasecmp(url, "https://", 8) == 0) host = url + 8;
  else if (g_ascii_strncasecmp(url, "http://", 7) == 0) host = url + 7;
  if (!host || !*host) {
    *err = g_strdup("invalid url");
    return NULL;
  }
  GError *gerr = NULL;
  if (!g_app_info_launch_default_for_uri(url, NULL, &gerr)) {
    *err = g_strdup(gerr ? gerr->message : "cannot open browser");
    g_clear_error(&gerr);
    return NULL;
  }
  return ju_ok_node();
}

/* Dispatch one envelope; returns reply JsonNode (payload or error object). */
static JsonNode *dispatch(const char *method, JsonObject *params, int *ok_out) {
  char *err = NULL;
  JsonNode *out = NULL;
  *ok_out = 1;

  if (!strcmp(method, "ping")) {
    JsonObject *o = json_object_new();
    json_object_set_boolean_member(o, "ok", TRUE);
    out = json_node_new(JSON_NODE_OBJECT); json_node_take_object(out, o);
  } else if (!strcmp(method, "series.list")) {
    out = series_list_json(g_db);
  } else if (!strcmp(method, "series.get")) {
    out = series_get_json(g_db, ju_get_string(params, "id", ""));
    if (!out) { *ok_out = 0; return ju_error_node("series not found"); }
  } else if (!strcmp(method, "series.create")) {
    out = series_create_json(g_db, params, &err);
  } else if (!strcmp(method, "series.update")) {
    out = series_update_json(g_db, ju_get_string(params, "id", ""), params, &err);
  } else if (!strcmp(method, "series.delete")) {
    out = series_delete_json(g_db, ju_get_string(params, "id", ""), &err);
  } else if (!strcmp(method, "publishers.fetchIcon")) {
    out = fetch_icon(params, &err);
    if (!out) { *ok_out = 0; JsonNode *e = ju_error_node(err ? err : "icon fetch failed"); g_free(err); return e; }
  } else if (!strncmp(method, "genres.", 7) || !strncmp(method, "publishers.", 11)) {
    const char *kind = !strncmp(method, "genres.", 7) ? "genres" : "publishers";
    const char *op = strchr(method, '.') + 1;
    const char *icon = !strcmp(kind, "publishers") && json_object_has_member(params, "icon")
        ? ju_get_string(params, "icon", "") : NULL;
    if (!strcmp(op, "list")) out = lookup_list_json(g_db, kind);
    else if (!strcmp(op, "create")) out = lookup_create_json(g_db, kind, ju_get_string(params, "name", ""), icon, &err);
    else if (!strcmp(op, "update")) out = lookup_update_json(g_db, kind, ju_get_string(params, "id", ""), ju_get_string(params, "name", ""), icon, &err);
    else if (!strcmp(op, "delete")) out = lookup_delete_json(g_db, kind, ju_get_string(params, "id", ""), &err);
    else { *ok_out = 0; return ju_error_node("unknown lookup method"); }
  } else if (!strcmp(method, "url.open")) {
    out = open_external_url(params, &err);
    if (!out) { *ok_out = 0; JsonNode *e = ju_error_node(err ? err : "cannot open url"); g_free(err); return e; }
  } else if (!strcmp(method, "db.export")) {
    char *path = run_file_dialog(toplevel(), TRUE);
    if (!path) { *ok_out = 0; return ju_error_node("cancelled"); }
    if (dataio_export_to(g_db, path, &err)) {
      JsonObject *o = json_object_new();
      json_object_set_string_member(o, "path", path);
      out = json_node_new(JSON_NODE_OBJECT); json_node_take_object(out, o);
    }
    g_free(path);
  } else if (!strcmp(method, "db.import")) {
    char *path = run_file_dialog(toplevel(), FALSE);
    if (!path) { *ok_out = 0; return ju_error_node("cancelled"); }
    long long count = 0;
    if (dataio_import_from(g_db, path, &err, &count)) {
      JsonObject *o = json_object_new();
      json_object_set_int_member(o, "series_count", count);
      out = json_node_new(JSON_NODE_OBJECT); json_node_take_object(out, o);
    }
    g_free(path);
  } else if (!strcmp(method, "db.merge")) {
    char *path = run_file_dialog(toplevel(), FALSE);
    if (!path) { *ok_out = 0; return ju_error_node("cancelled"); }
    MergeStats st;
    if (dataio_merge_from(g_db, path, &st, &err)) {
      JsonObject *o = json_object_new();
      json_object_set_int_member(o, "series_added", st.series_added);
      json_object_set_int_member(o, "series_updated", st.series_updated);
      json_object_set_int_member(o, "series_unchanged", st.series_unchanged);
      json_object_set_int_member(o, "genres_added", st.genres_added);
      json_object_set_int_member(o, "publishers_added", st.publishers_added);
      json_object_set_int_member(o, "reading_dates_added", st.reading_dates_added);
      out = json_node_new(JSON_NODE_OBJECT); json_node_take_object(out, o);
    }
    g_free(path);
  } else {
    *ok_out = 0;
    return ju_error_node("unknown method");
  }

  if (!out) {
    *ok_out = 0;
    JsonNode *e = ju_error_node(err ? err : "native call failed");
    g_free(err);
    return e;
  }
  return out;
}

void bridge_set_db(Db *db) { g_db = db; }

char *bridge_handle_message(const char *msg, int *ok_out) {
  JsonParser *parser = json_parser_new();
  GError *perr = NULL;
  if (!json_parser_load_from_data(parser, msg, -1, &perr)) {
    g_printerr("bridge: bad JSON from page: %s\n", perr ? perr->message : "?");
    g_clear_error(&perr);
    g_object_unref(parser);
    *ok_out = 0;
    return g_strdup("{\"error\":\"bad json\"}");
  }
  JsonNode *root = json_parser_get_root(parser);
  JsonObject *env = json_node_get_object(root);
  gboolean owns_params = FALSE;
  JsonObject *params = NULL;
  if (json_object_has_member(env, "params") &&
      JSON_NODE_TYPE(json_object_get_member(env, "params")) == JSON_NODE_OBJECT)
    params = json_node_get_object(json_object_get_member(env, "params"));
  if (!params) { params = json_object_new(); owns_params = TRUE; }
  const char *method = ju_get_string(env, "method", "");

  if (g_getenv("RM_DEBUG")) g_printerr("bridge: %s\n", method);
  int ok = 1;
  JsonNode *reply = dispatch(method, params, &ok);
  JsonGenerator *gen = json_generator_new();
  json_generator_set_root(gen, reply);
  char *payload = json_generator_to_data(gen, NULL);
  *ok_out = ok;
  json_node_free(reply);
  if (owns_params) json_object_unref(params);
  g_object_unref(gen);
  g_object_unref(parser);
  return payload;
}

static void on_script_message(WebKitUserContentManager *manager, WebKitJavascriptResult *js_result, gpointer user_data) {
  (void)manager; (void)user_data;
  JSCValue *value = webkit_javascript_result_get_js_value(js_result);
  if (!jsc_value_is_string(value)) return;
  char *msg = jsc_value_to_string(value); /* owned: must free */
  /* id is needed to route the reply; parse it here (cheap, small string) */
  long long id = 0;
  JsonParser *p = json_parser_new();
  if (json_parser_load_from_data(p, msg, -1, NULL)) {
    JsonObject *env = json_node_get_object(json_parser_get_root(p));
    id = ju_get_int(env, "id", 0);
  }
  g_object_unref(p);

  int ok = 1;
  char *payload = bridge_handle_message(msg, &ok);
  g_free(msg);
  char *call = g_strdup_printf("window.__nativeResolve(%lld, %s, %s)", id, payload, ok ? "true" : "false");
  webkit_web_view_evaluate_javascript(g_view, call, -1, NULL, NULL, NULL, NULL, NULL);
  g_free(call);
  g_free(payload);
}

void bridge_register(WebKitWebView *view, Db *db) {
  g_view = view;
  g_db = db;
  WebKitUserContentManager *cm = webkit_web_view_get_user_content_manager(view);
  g_signal_connect(cm, "script-message-received::native", G_CALLBACK(on_script_message), NULL);
  webkit_user_content_manager_register_script_message_handler(cm, "native");
}
