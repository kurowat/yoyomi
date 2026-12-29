#include "series.h"
#include "jsonutil.h"
#include <string.h>

static int interval_for(const char *t) {
  if (!t) return 0;
  if (!strcmp(t, "daily")) return 1;
  if (!strcmp(t, "weekly")) return 7;
  if (!strcmp(t, "biweekly")) return 14;
  if (!strcmp(t, "monthly_weekday")) return 30;
  return 0;
}

static int in_list(const char *v, const char **list) {
  for (; *list; list++) if (!strcmp(v, *list)) return 1;
  return 0;
}

/* Assemble one series row + its junctions into a JsonObject. */
static JsonObject *row_to_json(sqlite3 *sq, sqlite3_stmt *st) {
  const char *id = (const char *)sqlite3_column_text(st, 0);
  JsonObject *o = json_object_new();
  json_object_set_string_member(o, "id", id);
  json_object_set_string_member(o, "title", (const char *)sqlite3_column_text(st, 1));
  json_object_set_string_member(o, "type", (const char *)sqlite3_column_text(st, 2));
  json_object_set_string_member(o, "url", (const char *)sqlite3_column_text(st, 3) ?: "");
  json_object_set_string_member(o, "cover", (const char *)sqlite3_column_text(st, 4) ?: "");
  json_object_set_int_member(o, "episodes_read", sqlite3_column_int(st, 5));

  JsonArray *genres = json_array_new();
  sqlite3_stmt *q;
  sqlite3_prepare_v2(sq, "SELECT genre_id FROM series_genres WHERE series_id=? ORDER BY position", -1, &q, NULL);
  sqlite3_bind_text(q, 1, id, -1, SQLITE_TRANSIENT);
  while (sqlite3_step(q) == SQLITE_ROW) json_array_add_string_element(genres, (const char *)sqlite3_column_text(q, 0));
  sqlite3_finalize(q);
  json_object_set_array_member(o, "genre_ids", genres);

  JsonArray *tags = json_array_new();
  sqlite3_prepare_v2(sq, "SELECT publisher_id FROM series_publishers WHERE series_id=? ORDER BY position", -1, &q, NULL);
  sqlite3_bind_text(q, 1, id, -1, SQLITE_TRANSIENT);
  while (sqlite3_step(q) == SQLITE_ROW) json_array_add_string_element(tags, (const char *)sqlite3_column_text(q, 0));
  sqlite3_finalize(q);
  json_object_set_array_member(o, "publishers", tags);

  json_object_set_string_member(o, "status", (const char *)sqlite3_column_text(st, 6));
  if (sqlite3_column_type(st, 7) == SQLITE_NULL) json_object_set_null_member(o, "last_release_date");
  else json_object_set_string_member(o, "last_release_date", (const char *)sqlite3_column_text(st, 7));
  const char *stype = (const char *)sqlite3_column_text(st, 8);
  json_object_set_int_member(o, "release_interval", interval_for(stype));
  json_object_set_string_member(o, "schedule_type", stype);
  if (sqlite3_column_type(st, 9) == SQLITE_NULL) json_object_set_null_member(o, "schedule_day_of_week");
  else json_object_set_int_member(o, "schedule_day_of_week", sqlite3_column_int(st, 9));
  if (sqlite3_column_type(st, 10) == SQLITE_NULL) json_object_set_null_member(o, "schedule_week_of_month");
  else json_object_set_int_member(o, "schedule_week_of_month", sqlite3_column_int(st, 10));

  JsonArray *dates = json_array_new();
  sqlite3_prepare_v2(sq, "SELECT reading_date FROM reading_log WHERE series_id=? ORDER BY reading_date", -1, &q, NULL);
  sqlite3_bind_text(q, 1, id, -1, SQLITE_TRANSIENT);
  while (sqlite3_step(q) == SQLITE_ROW) json_array_add_string_element(dates, (const char *)sqlite3_column_text(q, 0));
  sqlite3_finalize(q);
  json_object_set_array_member(o, "reading_dates", dates);

  json_object_set_string_member(o, "created_at", (const char *)sqlite3_column_text(st, 11));
  json_object_set_string_member(o, "updated_at", (const char *)sqlite3_column_text(st, 12));
  return o;
}

static const char *COLS =
  "id,title,type,url,cover,episodes_read,status,last_release_date,schedule_type,"
  "schedule_day_of_week,schedule_week_of_month,created_at,updated_at";

JsonNode *series_list_json(Db *db) {
  sqlite3 *sq = db_handle(db);
  JsonObject *root = json_object_new();
  JsonArray *arr = json_array_new();
  sqlite3_stmt *st;
  char *sql = g_strdup_printf("SELECT %s FROM series", COLS);
  sqlite3_prepare_v2(sq, sql, -1, &st, NULL);
  while (sqlite3_step(st) == SQLITE_ROW) {
    JsonNode *n = json_node_new(JSON_NODE_OBJECT);
    json_node_take_object(n, row_to_json(sq, st));
    json_array_add_element(arr, n);
  }
  sqlite3_finalize(st);
  g_free(sql);
  json_object_set_array_member(root, "series", arr);
  JsonNode *n = json_node_new(JSON_NODE_OBJECT);
  json_node_take_object(n, root);
  return n;
}

JsonNode *series_get_json(Db *db, const char *id) {
  sqlite3 *sq = db_handle(db);
  sqlite3_stmt *st;
  char *sql = g_strdup_printf("SELECT %s FROM series WHERE id=?", COLS);
  sqlite3_prepare_v2(sq, sql, -1, &st, NULL);
  sqlite3_bind_text(st, 1, id, -1, SQLITE_TRANSIENT);
  JsonObject *o = NULL;
  if (sqlite3_step(st) == SQLITE_ROW) o = row_to_json(sq, st);
  sqlite3_finalize(st);
  g_free(sql);
  if (!o) return NULL;
  JsonObject *root = json_object_new();
  json_object_set_object_member(root, "series", o);
  JsonNode *n = json_node_new(JSON_NODE_OBJECT);
  json_node_take_object(n, root);
  return n;
}

typedef struct {
  char *id, *title, *type, *url, *cover, *status, *last_release_date, *schedule_type;
  long long episodes_read;
  int dow, has_dow, wom, has_wom;
  char *created_at;
} SeriesRow;

static void row_fill_from_params(SeriesRow *r, JsonObject *p, const char *fallback_created) {
  static const char *TYPES[] = {"manga", "light_novel", NULL};
  static const char *STS[] = {"ongoing", "completed", "paused", NULL};
  static const char *SCH[] = {"daily", "weekly", "biweekly", "monthly_weekday", "irregular", NULL};
  const char *t = ju_get_string(p, "type", "manga");
  const char *st = ju_get_string(p, "status", "ongoing");
  const char *sc = ju_get_string(p, "schedule_type", "irregular");
  r->title = g_strdup(ju_get_string(p, "title", ""));
  r->type = g_strdup(in_list(t, TYPES) ? t : "manga");
  r->url = g_strdup(ju_get_string(p, "url", ""));
  r->cover = g_strdup(ju_get_string(p, "cover", ""));
  r->episodes_read = ju_get_int(p, "episodes_read", 0);
  if (r->episodes_read < 0) r->episodes_read = 0;
  r->status = g_strdup(in_list(st, STS) ? st : "ongoing");
  const char *lrd = ju_get_string(p, "last_release_date", "");
  r->last_release_date = (lrd && *lrd) ? g_strdup(lrd) : NULL;
  r->schedule_type = g_strdup(in_list(sc, SCH) ? sc : "irregular");
  r->has_dow = ju_get_int_opt(p, "schedule_day_of_week", &r->dow) && r->dow >= 0 && r->dow <= 6;
  r->has_wom = ju_get_int_opt(p, "schedule_week_of_month", &r->wom) && r->wom >= 1 && r->wom <= 4;
  r->created_at = g_strdup(fallback_created ? fallback_created : ju_get_string(p, "created_at", NULL) ?: "");
}

static void row_clear(SeriesRow *r) {
  g_free(r->id); g_free(r->title); g_free(r->type); g_free(r->url); g_free(r->cover);
  g_free(r->status); g_free(r->last_release_date); g_free(r->schedule_type); g_free(r->created_at);
}

static int replace_links(sqlite3 *sq, const char *id, JsonObject *p, char **err) {
  sqlite3_stmt *st;
  sqlite3_prepare_v2(sq, "DELETE FROM series_genres WHERE series_id=?", -1, &st, NULL);
  sqlite3_bind_text(st, 1, id, -1, SQLITE_TRANSIENT); sqlite3_step(st); sqlite3_finalize(st);
  sqlite3_prepare_v2(sq, "DELETE FROM series_publishers WHERE series_id=?", -1, &st, NULL);
  sqlite3_bind_text(st, 1, id, -1, SQLITE_TRANSIENT); sqlite3_step(st); sqlite3_finalize(st);
  sqlite3_prepare_v2(sq, "DELETE FROM reading_log WHERE series_id=?", -1, &st, NULL);
  sqlite3_bind_text(st, 1, id, -1, SQLITE_TRANSIENT); sqlite3_step(st); sqlite3_finalize(st);

  char **genres = ju_dedupe(ju_get_string_array(p, "genre_ids"));
  sqlite3_prepare_v2(sq, "INSERT INTO series_genres VALUES (?,?,?)", -1, &st, NULL);
  for (int i = 0; genres[i]; i++) {
    sqlite3_bind_text(st, 1, id, -1, SQLITE_TRANSIENT);
    sqlite3_bind_text(st, 2, genres[i], -1, SQLITE_TRANSIENT);
    sqlite3_bind_int(st, 3, i);
    if (sqlite3_step(st) != SQLITE_DONE) { *err = g_strdup(sqlite3_errmsg(sq)); sqlite3_finalize(st); g_strfreev(genres); return 0; }
    sqlite3_reset(st);
  }
  sqlite3_finalize(st); g_strfreev(genres);

  char **tags = ju_dedupe(ju_get_string_array(p, "publishers"));
  sqlite3_prepare_v2(sq, "INSERT INTO series_publishers VALUES (?,?,?)", -1, &st, NULL);
  for (int i = 0; tags[i]; i++) {
    sqlite3_bind_text(st, 1, id, -1, SQLITE_TRANSIENT);
    sqlite3_bind_text(st, 2, tags[i], -1, SQLITE_TRANSIENT);
    sqlite3_bind_int(st, 3, i);
    if (sqlite3_step(st) != SQLITE_DONE) { *err = g_strdup(sqlite3_errmsg(sq)); sqlite3_finalize(st); g_strfreev(tags); return 0; }
    sqlite3_reset(st);
  }
  sqlite3_finalize(st); g_strfreev(tags);

  char **dates = ju_get_string_array(p, "reading_dates");
  sqlite3_prepare_v2(sq, "INSERT OR IGNORE INTO reading_log VALUES (?,?)", -1, &st, NULL);
  for (int i = 0; dates[i]; i++) {
    sqlite3_bind_text(st, 1, id, -1, SQLITE_TRANSIENT);
    sqlite3_bind_text(st, 2, dates[i], -1, SQLITE_TRANSIENT);
    if (sqlite3_step(st) != SQLITE_DONE) { *err = g_strdup(sqlite3_errmsg(sq)); sqlite3_finalize(st); g_strfreev(dates); return 0; }
    sqlite3_reset(st);
  }
  sqlite3_finalize(st); g_strfreev(dates);
  return 1;
}

static void bind_row(sqlite3_stmt *st, SeriesRow *r, const char *updated_at) {
  sqlite3_bind_text(st, 1, r->id, -1, SQLITE_TRANSIENT);
  sqlite3_bind_text(st, 2, r->title, -1, SQLITE_TRANSIENT);
  sqlite3_bind_text(st, 3, r->type, -1, SQLITE_TRANSIENT);
  sqlite3_bind_text(st, 4, r->url, -1, SQLITE_TRANSIENT);
  sqlite3_bind_text(st, 5, r->cover, -1, SQLITE_TRANSIENT);
  sqlite3_bind_int64(st, 6, r->episodes_read);
  sqlite3_bind_text(st, 7, r->status, -1, SQLITE_TRANSIENT);
  if (r->last_release_date) sqlite3_bind_text(st, 8, r->last_release_date, -1, SQLITE_TRANSIENT);
  else sqlite3_bind_null(st, 8);
  sqlite3_bind_text(st, 9, r->schedule_type, -1, SQLITE_TRANSIENT);
  if (r->has_dow) sqlite3_bind_int(st, 10, r->dow); else sqlite3_bind_null(st, 10);
  if (r->has_wom) sqlite3_bind_int(st, 11, r->wom); else sqlite3_bind_null(st, 11);
  sqlite3_bind_text(st, 12, r->created_at, -1, SQLITE_TRANSIENT);
  sqlite3_bind_text(st, 13, updated_at, -1, SQLITE_TRANSIENT);
}

static char *now_iso(void) {
  GDateTime *t = g_date_time_new_now_utc();
  char *s = g_date_time_format(t, "%Y-%m-%dT%H:%M:%S.%fZ");
  g_date_time_unref(t);
  return s;
}

JsonNode *series_create_json(Db *db, JsonObject *p, char **err) {
  sqlite3 *sq = db_handle(db);
  SeriesRow r = {0};
  row_fill_from_params(&r, p, NULL);
  r.id = db_new_uid();
  if (!r.created_at || !*r.created_at) { g_free(r.created_at); r.created_at = now_iso(); }
  char *now = now_iso();
  sqlite3_exec(sq, "BEGIN IMMEDIATE", NULL, NULL, NULL);
  sqlite3_stmt *st;
  sqlite3_prepare_v2(sq,
    "INSERT INTO series (id,title,type,url,cover,episodes_read,status,last_release_date,schedule_type,"
    "schedule_day_of_week,schedule_week_of_month,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", -1, &st, NULL);
  bind_row(st, &r, now);
  int rc = sqlite3_step(st);
  sqlite3_finalize(st);
  if (rc != SQLITE_DONE) {
    *err = g_strdup(sqlite3_errmsg(sq));
    sqlite3_exec(sq, "ROLLBACK", NULL, NULL, NULL);
    row_clear(&r); g_free(now); return NULL;
  }
  if (!replace_links(sq, r.id, p, err)) {
    sqlite3_exec(sq, "ROLLBACK", NULL, NULL, NULL);
    row_clear(&r); g_free(now); return NULL;
  }
  sqlite3_exec(sq, "COMMIT", NULL, NULL, NULL);
  JsonNode *out = series_get_json(db, r.id);
  row_clear(&r); g_free(now);
  return out;
}

JsonNode *series_update_json(Db *db, const char *id, JsonObject *p, char **err) {
  sqlite3 *sq = db_handle(db);
  JsonNode *existing = series_get_json(db, id);
  if (!existing) { *err = g_strdup("series not found"); return NULL; }
  /* merge: existing fields overridden by params (unwrap {series:{...}} first) */
  JsonObject *merged = json_object_new();
  JsonObject *eo = json_object_get_object_member(json_node_get_object(existing), "series");
  GList *members = json_object_get_members(eo);
  for (GList *l = members; l; l = l->next) {
    const char *k = l->data;
    JsonNode *v = json_node_copy(json_object_get_member(eo, k));
    json_object_set_member(merged, k, v);
  }
  g_list_free(members);
  /* keys present in params override (id immutable) */
  GList *keys = json_object_get_members(p);
  for (GList *kl = keys; kl; kl = kl->next) {
    const char *k = kl->data;
    if (!strcmp(k, "id")) continue;
    json_object_set_member(merged, k, json_node_copy(json_object_get_member(p, k)));
  }
  g_list_free(keys);
  json_node_free(existing);

  SeriesRow r = {0};
  row_fill_from_params(&r, merged, ju_get_string(merged, "created_at", NULL));
  r.id = g_strdup(id);
  char *now = now_iso();
  sqlite3_exec(sq, "BEGIN IMMEDIATE", NULL, NULL, NULL);
  sqlite3_stmt *st;
  sqlite3_prepare_v2(sq,
    "UPDATE series SET title=?,type=?,url=?,cover=?,episodes_read=?,status=?,last_release_date=?,schedule_type=?,"
    "schedule_day_of_week=?,schedule_week_of_month=?,updated_at=? WHERE id=?", -1, &st, NULL);
  sqlite3_bind_text(st, 1, r.title, -1, SQLITE_TRANSIENT);
  sqlite3_bind_text(st, 2, r.type, -1, SQLITE_TRANSIENT);
  sqlite3_bind_text(st, 3, r.url, -1, SQLITE_TRANSIENT);
  sqlite3_bind_text(st, 4, r.cover, -1, SQLITE_TRANSIENT);
  sqlite3_bind_int64(st, 5, r.episodes_read);
  sqlite3_bind_text(st, 6, r.status, -1, SQLITE_TRANSIENT);
  if (r.last_release_date) sqlite3_bind_text(st, 7, r.last_release_date, -1, SQLITE_TRANSIENT); else sqlite3_bind_null(st, 7);
  sqlite3_bind_text(st, 8, r.schedule_type, -1, SQLITE_TRANSIENT);
  if (r.has_dow) sqlite3_bind_int(st, 9, r.dow); else sqlite3_bind_null(st, 9);
  if (r.has_wom) sqlite3_bind_int(st, 10, r.wom); else sqlite3_bind_null(st, 10);
  sqlite3_bind_text(st, 11, now, -1, SQLITE_TRANSIENT);
  sqlite3_bind_text(st, 12, id, -1, SQLITE_TRANSIENT);
  int rc = sqlite3_step(st);
  sqlite3_finalize(st);
  if (rc != SQLITE_DONE) {
    *err = g_strdup(sqlite3_errmsg(sq));
    sqlite3_exec(sq, "ROLLBACK", NULL, NULL, NULL);
    row_clear(&r); g_free(now); json_object_unref(merged); return NULL;
  }
  if (!replace_links(sq, id, merged, err)) {
    sqlite3_exec(sq, "ROLLBACK", NULL, NULL, NULL);
    row_clear(&r); g_free(now); json_object_unref(merged); return NULL;
  }
  sqlite3_exec(sq, "COMMIT", NULL, NULL, NULL);
  JsonNode *out = series_get_json(db, id);
  row_clear(&r); g_free(now); json_object_unref(merged);
  return out;
}

JsonNode *series_delete_json(Db *db, const char *id, char **err) {
  sqlite3 *sq = db_handle(db);
  sqlite3_stmt *st;
  sqlite3_prepare_v2(sq, "DELETE FROM series WHERE id=?", -1, &st, NULL);
  sqlite3_bind_text(st, 1, id, -1, SQLITE_TRANSIENT);
  int rc = sqlite3_step(st);
  sqlite3_finalize(st);
  if (rc != SQLITE_DONE) { *err = g_strdup(sqlite3_errmsg(sq)); return NULL; }
  return ju_ok_node();
}
