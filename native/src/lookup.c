#include "lookup.h"
#include "jsonutil.h"
#include <string.h>
#include <unistd.h>

static JsonNode *wrap(JsonObject *o) {
  JsonNode *n = json_node_new(JSON_NODE_OBJECT);
  json_node_take_object(n, o);
  return n;
}

JsonNode *lookup_list_json(Db *db, const char *kind) {
  sqlite3 *sq = db_handle(db);
  JsonObject *root = json_object_new();
  JsonArray *arr = json_array_new();
  sqlite3_stmt *st;
  gboolean pubs = !strcmp(kind, "publishers");
  char *sql = g_strdup_printf("SELECT id, name%s FROM %s", pubs ? ", icon" : "", kind);
  sqlite3_prepare_v2(sq, sql, -1, &st, NULL);
  while (sqlite3_step(st) == SQLITE_ROW) {
    JsonObject *o = json_object_new();
    json_object_set_string_member(o, "id", (const char *)sqlite3_column_text(st, 0));
    json_object_set_string_member(o, "name", (const char *)sqlite3_column_text(st, 1));
    if (pubs) json_object_set_string_member(o, "icon", (const char *)sqlite3_column_text(st, 2) ?: "");
    JsonNode *n = json_node_new(JSON_NODE_OBJECT);
    json_node_take_object(n, o);
    json_array_add_element(arr, n);
  }
  sqlite3_finalize(st); g_free(sql);
  json_object_set_array_member(root, kind, arr);
  return wrap(root);
}

static JsonNode *singular_result(const char *kind, const char *id, const char *name) {
  const char *key = !strcmp(kind, "genres") ? "genre" : "publisher";
  JsonObject *inner = json_object_new();
  json_object_set_string_member(inner, "id", id);
  json_object_set_string_member(inner, "name", name);
  JsonObject *root = json_object_new();
  json_object_set_object_member(root, key, inner);
  return wrap(root);
}

JsonNode *lookup_create_json(Db *db, const char *kind, const char *name, const char *icon, char **err) {
  if (!name || !*name) { *err = g_strdup("Invalid name"); return NULL; }
  char *trimmed = g_strstrip(g_strdup(name));
  char *id = db_new_uid();
  sqlite3 *sq = db_handle(db);
  sqlite3_stmt *st;
  gboolean pubs = !strcmp(kind, "publishers");
  char *sql = g_strdup_printf("INSERT INTO %s (id, name%s) VALUES (?, ?%s)", kind, pubs ? ", icon" : "", pubs ? ", ?" : "");
  sqlite3_prepare_v2(sq, sql, -1, &st, NULL);
  sqlite3_bind_text(st, 1, id, -1, SQLITE_TRANSIENT);
  sqlite3_bind_text(st, 2, trimmed, -1, SQLITE_TRANSIENT);
  if (pubs) sqlite3_bind_text(st, 3, icon ? icon : "", -1, SQLITE_TRANSIENT);
  int rc = sqlite3_step(st);
  sqlite3_finalize(st);
  if (rc != SQLITE_DONE) { *err = g_strdup(sqlite3_errmsg(sq)); g_free(sql); g_free(trimmed); g_free(id); return NULL; }
  JsonNode *out = singular_result(kind, id, trimmed);
  g_free(sql); g_free(trimmed); g_free(id);
  return out;
}

JsonNode *lookup_update_json(Db *db, const char *kind, const char *id, const char *name, const char *icon, char **err) {
  if (!name || !*name) { *err = g_strdup("Invalid name"); return NULL; }
  char *trimmed = g_strstrip(g_strdup(name));
  sqlite3 *sq = db_handle(db);
  sqlite3_stmt *st;
  gboolean pubs = !strcmp(kind, "publishers");
  char *sql;
  if (pubs && icon) sql = g_strdup_printf("UPDATE %s SET name=?, icon=? WHERE id=?", kind);
  else sql = g_strdup_printf("UPDATE %s SET name=? WHERE id=?", kind);
  sqlite3_prepare_v2(sq, sql, -1, &st, NULL);
  sqlite3_bind_text(st, 1, trimmed, -1, SQLITE_TRANSIENT);
  if (pubs && icon) { sqlite3_bind_text(st, 2, icon, -1, SQLITE_TRANSIENT); sqlite3_bind_text(st, 3, id, -1, SQLITE_TRANSIENT); }
  else sqlite3_bind_text(st, 2, id, -1, SQLITE_TRANSIENT);
  int rc = sqlite3_step(st);
  sqlite3_finalize(st);
  if (rc != SQLITE_DONE) { *err = g_strdup(sqlite3_errmsg(sq)); g_free(sql); g_free(trimmed); return NULL; }
  JsonNode *out = singular_result(kind, id, trimmed);
  g_free(sql); g_free(trimmed);
  return out;
}

JsonNode *lookup_delete_json(Db *db, const char *kind, const char *id, char **err) {
  sqlite3 *sq = db_handle(db);
  if (!strcmp(kind, "genres")) {
    sqlite3_stmt *st;
    sqlite3_prepare_v2(sq, "SELECT COUNT(*) FROM series_genres WHERE genre_id=?", -1, &st, NULL);
    sqlite3_bind_text(st, 1, id, -1, SQLITE_TRANSIENT);
    int in_use = (sqlite3_step(st) == SQLITE_ROW && sqlite3_column_int(st, 0) > 0);
    sqlite3_finalize(st);
    if (in_use) { *err = g_strdup("Genre in use"); return NULL; }
  }
  sqlite3_stmt *st;
  char *sql = g_strdup_printf("DELETE FROM %s WHERE id=?", kind);
  char *iconfile = NULL;
  if (!strcmp(kind, "publishers")) {
    sqlite3_stmt *q;
    sqlite3_prepare_v2(sq, "SELECT icon FROM publishers WHERE id=?", -1, &q, NULL);
    sqlite3_bind_text(q, 1, id, -1, SQLITE_TRANSIENT);
    if (sqlite3_step(q) == SQLITE_ROW) iconfile = g_strdup((const char *)sqlite3_column_text(q, 0) ?: "");
    sqlite3_finalize(q);
  }
  sqlite3_prepare_v2(sq, sql, -1, &st, NULL);
  sqlite3_bind_text(st, 1, id, -1, SQLITE_TRANSIENT);
  int rc = sqlite3_step(st);
  sqlite3_finalize(st); g_free(sql);
  if (rc == SQLITE_DONE && iconfile && *iconfile) {
    char *fp = g_build_filename(db_assets_dir(db), g_path_get_basename(iconfile), NULL);
    unlink(fp); g_free(fp);
  }
  g_free(iconfile);
  if (rc != SQLITE_DONE) { *err = g_strdup(sqlite3_errmsg(sq)); return NULL; }
  return ju_ok_node();
}
