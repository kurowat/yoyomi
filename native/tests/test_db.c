/* Headless tests for db/series/lookup/dataio modules (no GTK window needed).
   Build+run: make -C native test */
#include "../src/db.h"
#include "../src/series.h"
#include "../src/lookup.h"
#include "../src/dataio.h"
#include "../src/bridge.h"
#include "../src/jsonutil.h"
#include <stdio.h>
#include <string.h>
#include <assert.h>

static JsonObject *obj_from(const char *json) {
  JsonParser *p = json_parser_new();
  if (!json_parser_load_from_data(p, json, -1, NULL)) { g_object_unref(p); return NULL; }
  JsonObject *o = json_object_ref(json_node_get_object(json_parser_get_root(p)));
  g_object_unref(p);
  return o; /* caller unrefs */
}

static const char *series_title(JsonNode *node) {
  JsonObject *root = json_node_get_object(node);
  JsonObject *s = json_object_get_object_member(root, "series");
  return s ? ju_get_string(s, "title", "") : "";
}

static void exec_sql(Db *db, const char *sql) {
  char *err = NULL;
  if (sqlite3_exec(db_handle(db), sql, NULL, NULL, &err) != SQLITE_OK) {
    fprintf(stderr, "SQL failed: %s\n", err ? err : "?");
    sqlite3_free(err);
    assert(0);
  }
}

static long long scalar(Db *db, const char *sql) {
  sqlite3_stmt *st = NULL;
  assert(sqlite3_prepare_v2(db_handle(db), sql, -1, &st, NULL) == SQLITE_OK);
  long long v = -1;
  if (sqlite3_step(st) == SQLITE_ROW) v = sqlite3_column_int64(st, 0);
  sqlite3_finalize(st);
  return v;
}

static char *scalar_text(Db *db, const char *sql) {
  sqlite3_stmt *st = NULL;
  assert(sqlite3_prepare_v2(db_handle(db), sql, -1, &st, NULL) == SQLITE_OK);
  char *v = NULL;
  if (sqlite3_step(st) == SQLITE_ROW) {
    const char *s = (const char *)sqlite3_column_text(st, 0);
    if (s) v = g_strdup(s);
  }
  sqlite3_finalize(st);
  return v;
}

int main(void) {
  char *dir = g_dir_make_tmp("rm-native-test-XXXXXX", NULL);
  assert(dir);
  char *dbpath = g_build_filename(dir, "test.db", NULL);
  Db *db = db_open_path(dbpath);
  assert(db && db_handle(db));

  char *err = NULL;
  /* genre create + uniqueness */
  JsonNode *g = lookup_create_json(db, "genres", "アクション", NULL, &err);
  assert(g);
  JsonObject *go = json_object_get_object_member(json_node_get_object(g), "genre");
  char *gid = g_strdup(ju_get_string(go, "id", ""));
  assert(lookup_create_json(db, "genres", "アクション", NULL, &err) == NULL && err);
  g_free(err); err = NULL;
  json_node_free(g);

  /* series create with junctions + reading log; second publisher ignored */
  JsonNode *p1n = lookup_create_json(db, "publishers", "出版社1", NULL, &err);
  JsonNode *p2n = lookup_create_json(db, "publishers", "出版社2", NULL, &err);
  assert(p1n && p2n && !err);
  char *p1id = g_strdup(ju_get_string(json_object_get_object_member(json_node_get_object(p1n), "publisher"), "id", ""));
  char *p2id = g_strdup(ju_get_string(json_object_get_object_member(json_node_get_object(p2n), "publisher"), "id", ""));
  json_node_free(p1n); json_node_free(p2n);
  assert(*p1id && *p2id);

  JsonObject *params = obj_from("{\"title\":\"C Test\",\"type\":\"manga\",\"status\":\"ongoing\","
                                "\"schedule_type\":\"weekly\",\"schedule_day_of_week\":2,"
                                "\"reading_dates\":[\"2026-12-22\"]}");
  /* inject genre id + two publisher ids */
  JsonArray *ga = json_array_new();
  json_array_add_string_element(ga, gid);
  json_object_set_array_member(params, "genre_ids", ga);
  JsonArray *pa = json_array_new();
  json_array_add_string_element(pa, p1id);
  json_array_add_string_element(pa, p2id);
  json_object_set_array_member(params, "publishers", pa);
  char *params_json = NULL;
  JsonNode *created = series_create_json(db, params, &err);
  assert(created && !err);
  assert(!strcmp(series_title(created), "C Test"));
  JsonObject *created_series = json_object_get_object_member(json_node_get_object(created), "series");
  char *id = g_strdup(ju_get_string(created_series, "id", ""));
  JsonArray *created_pubs = json_object_get_array_member(created_series, "publishers");
  assert(*id && json_array_get_length(created_pubs) == 1);
  assert(!strcmp(json_array_get_string_element(created_pubs, 0), p1id));
  json_node_free(created);
  json_object_unref(params);
  {
    char *dup_sql = g_strdup_printf(
      "INSERT INTO series_publishers (series_id, publisher_id, position) VALUES ('%s','%s',1)", id, p2id);
    char *duperr = NULL;
    assert(sqlite3_exec(db_handle(db), dup_sql, NULL, NULL, &duperr) != SQLITE_OK);
    sqlite3_free(duperr);
    g_free(dup_sql);
  }
  g_free(p1id); g_free(p2id);

  /* list count */
  JsonNode *list = series_list_json(db);
  JsonArray *arr = json_object_get_array_member(json_node_get_object(list), "series");
  assert(json_array_get_length(arr) == 1);
  json_node_free(list); list = NULL;
  params_json = NULL; (void)params_json;

  /* genre delete restricted while in use */
  assert(lookup_delete_json(db, "genres", gid, &err) == NULL && err);
  g_free(err); err = NULL;

  /* export -> delete -> import round trip */
  char *export_path = g_build_filename(dir, "export.db", NULL);
  assert(dataio_export_to(db, export_path, &err));
  JsonNode *del = series_delete_json(db, id, &err);
  assert(del);
  json_node_free(del);
  list = series_list_json(db);
  arr = json_object_get_array_member(json_node_get_object(list), "series");
  assert(json_array_get_length(arr) == 0);
  json_node_free(list); list = NULL;

  long long count = -1;
  assert(dataio_import_from(db, export_path, &err, &count));
  assert(count == 1);
  list = series_list_json(db);
  arr = json_object_get_array_member(json_node_get_object(list), "series");
  assert(json_array_get_length(arr) == 1);
  json_node_free(list); list = NULL;

  /* corrupt import rejected, data intact */
  char *bad = g_build_filename(dir, "bad.db", NULL);
  g_file_set_contents(bad, "not a sqlite file", -1, NULL);
  assert(!dataio_import_from(db, bad, &err, &count));
  g_free(err); err = NULL;
  list = series_list_json(db);
  arr = json_object_get_array_member(json_node_get_object(list), "series");
  assert(json_array_get_length(arr) == 1);
  json_node_free(list); list = NULL;

  bridge_set_db(db);
  /* regression: partial update (status/episodes/dates only) must preserve title.
     Reproduces the wrapper-merge bug where +1/logRead updates were rejected. */
  {
    int ok = 0;
    char *env = g_strdup_printf("{\"id\":9,\"method\":\"series.update\","
      "\"params\":{\"id\":\"%s\",\"status\":\"completed\",\"episodes_read\":9,\"reading_dates\":[\"2026-12-29\"]}}", id);
    char *r = bridge_handle_message(env, &ok);
    g_free(env);
    assert(ok && r); /* title preservation checked via get below */
    g_free(r);
    JsonNode *got = series_get_json(db, id);
    JsonObject *go = json_object_get_object_member(json_node_get_object(got), "series");
    assert(!strcmp(ju_get_string(go, "title", ""), "C Test"));
    assert(!strcmp(ju_get_string(go, "status", ""), "completed"));
    assert(ju_get_int(go, "episodes_read", 0) == 9);
    json_node_free(got);
  }

  /* url.open rejects non-http(s) schemes without launching anything */
  {
    int ok = 1;
    char *r = bridge_handle_message("{\"id\":4,\"method\":\"url.open\",\"params\":{\"url\":\"file:///etc/passwd\"}}", &ok);
    assert(!ok && r && strstr(r, "invalid url"));
    g_free(r);
    ok = 1;
    r = bridge_handle_message("{\"id\":5,\"method\":\"url.open\",\"params\":{\"url\":\"javascript:alert(1)\"}}", &ok);
    assert(!ok && r && strstr(r, "invalid url"));
    g_free(r);
  }

  /* bridge loop: per-call leak amplification (ping + list + mutations) */
  for (int i = 0; i < 2000; i++) {
    int ok = 0;
    char *r = bridge_handle_message("{\"id\":1,\"method\":\"ping\",\"params\":{}}", &ok);
    assert(ok && r); g_free(r);
    r = bridge_handle_message("{\"id\":2,\"method\":\"series.list\",\"params\":{}}", &ok);
    assert(ok && r); g_free(r);
  }
  for (int i = 0; i < 200; i++) {
    int ok = 0;
    char *env = g_strdup_printf("{\"id\":3,\"method\":\"series.create\",\"params\":{\"title\":\"Loop %d\",\"type\":\"manga\"}}", i);
    char *r = bridge_handle_message(env, &ok);
    assert(ok && r); g_free(r); g_free(env);
  }
  list = series_list_json(db);
  arr = json_object_get_array_member(json_node_get_object(list), "series");
  assert(json_array_get_length(arr) == 201);
  json_node_free(list); list = NULL;

  /* ---- merge import ---- */
  {
    char *mdir = g_dir_make_tmp("rm-merge-test-XXXXXX", NULL);
    assert(mdir);
    char *live_path = g_build_filename(mdir, "live.db", NULL);
    char *src_path = g_build_filename(mdir, "src.db", NULL);
    char *fresh_path = g_build_filename(mdir, "fresh.db", NULL);
    char *bad2 = g_build_filename(mdir, "bad.db", NULL);
    Db *live = db_open_path(live_path);
    Db *src = db_open_path(src_path);
    assert(live && db_handle(live) && src && db_handle(src));

    exec_sql(live,
      "INSERT INTO genres (id,name) VALUES ('g-live-1','Action'),('g-live-2','LiveOnly');"
      "INSERT INTO publishers (id,name,icon) VALUES ('p-live-1','PubA','live.png'),"
        "('p-live-2','SameName','live-icon.png'),('p-live-3','BlankIcon','');"
      "INSERT INTO series (id,title,type,url,cover,episodes_read,status,last_release_date,"
        "schedule_type,schedule_day_of_week,schedule_week_of_month,created_at,updated_at) VALUES"
        "('s-live-1','Alpha','manga','http://live','live.jpg',5,'completed','2026-01-01',"
          "'weekly',1,NULL,'2026-01-01T00:00:00Z','2026-01-02T00:00:00Z'),"
        "('s-live-2','Beta','manga','','',0,'ongoing',NULL,'irregular',NULL,NULL,"
          "'2026-01-01T00:00:00Z','2026-01-02T00:00:00Z'),"
        "('s-live-3','Foo Bar','manga','','',1,'ongoing',NULL,'irregular',NULL,NULL,"
          "'2026-01-01T00:00:00Z','2026-01-05T00:00:00Z'),"
        "('s-live-4','Foo Bar','light_novel','','',1,'ongoing',NULL,'irregular',NULL,NULL,"
          "'2026-01-01T00:00:00Z','2026-01-05T00:00:00Z');"
      "INSERT INTO series_genres VALUES ('s-live-1','g-live-1',0);"
      "INSERT INTO series_publishers VALUES ('s-live-1','p-live-1',0);"
      "INSERT INTO reading_log VALUES ('s-live-1','2026-01-01');");

    exec_sql(src,
      "INSERT INTO genres (id,name) VALUES ('g-imp-1','action'),('g-imp-new','Isekai'),"
        "('g-live-2','Collide');"
      "INSERT INTO publishers (id,name,icon) VALUES ('p-imp-1','puba','imp.png'),"
        "('p-imp-2','NewPub','new.png'),('p-imp-3','SameName','imp-icon.png'),"
        "('p-imp-4','BlankIcon','filled.png');"
      "INSERT INTO series (id,title,type,url,cover,episodes_read,status,last_release_date,"
        "schedule_type,schedule_day_of_week,schedule_week_of_month,created_at,updated_at) VALUES"
        "('s-live-1','Alpha Renamed','manga','http://imp','imp.jpg',8,'ongoing','2026-02-01',"
          "'daily',NULL,NULL,'2025-12-01T00:00:00Z','2026-03-01T00:00:00Z'),"
        "('s-imp-2','  foo   bar ','manga','http://imp-beta','imp-beta.jpg',2,'ongoing',NULL,"
          "'irregular',NULL,NULL,'2024-01-01T00:00:00Z','2024-02-01T00:00:00Z'),"
        "('s-imp-fw','ＦＯＯ　ＢＡＲ','manga','','',4,'ongoing',NULL,"
          "'irregular',NULL,NULL,'2019-01-01T00:00:00Z','2019-01-01T00:00:00Z'),"
        "('s-imp-ln','Foo Bar','light_novel','','',7,'ongoing',NULL,'irregular',NULL,NULL,"
          "'2024-01-01T00:00:00Z','2024-02-01T00:00:00Z'),"
        "('s-imp-new','Gamma','manga','','',3,'ongoing','2026-04-01','monthly_weekday',2,3,"
          "'2026-04-01T00:00:00Z','2026-04-02T00:00:00Z');"
      "INSERT INTO series_genres VALUES ('s-live-1','g-imp-1',0),('s-imp-new','g-imp-new',0);"
      "INSERT INTO series_publishers VALUES ('s-live-1','p-imp-2',0),('s-imp-new','p-imp-3',0);"
      "INSERT INTO reading_log VALUES ('s-live-1','2026-01-01'),('s-live-1','2026-02-02'),"
        "('s-imp-2','2026-03-03'),('s-imp-fw','2026-05-05'),"
        "('s-imp-new','2026-04-01'),('s-imp-new','2026-04-02');");

    MergeStats st = {0};
    gboolean mok = dataio_merge_from(live, src_path, &st, &err);
    if (!mok) fprintf(stderr, "merge failed: %s\n", err ? err : "?");
    assert(mok);
    assert(st.series_added == 1 && st.series_updated == 3 && st.series_unchanged == 0);
    assert(st.genres_added == 2 && st.publishers_added == 1);
    assert(st.reading_dates_added == 5);

    /* series matched by id: live metadata wins, progress max, links/log merged */
    char *v = scalar_text(live, "SELECT title FROM series WHERE id='s-live-1'");
    assert(!strcmp(v, "Alpha")); g_free(v);
    assert(scalar(live, "SELECT episodes_read FROM series WHERE id='s-live-1'") == 8);
    v = scalar_text(live, "SELECT status FROM series WHERE id='s-live-1'");
    assert(!strcmp(v, "completed")); g_free(v);
    v = scalar_text(live, "SELECT url FROM series WHERE id='s-live-1'");
    assert(!strcmp(v, "http://live")); g_free(v);
    v = scalar_text(live, "SELECT cover FROM series WHERE id='s-live-1'");
    assert(!strcmp(v, "live.jpg")); g_free(v);
    v = scalar_text(live, "SELECT last_release_date FROM series WHERE id='s-live-1'");
    assert(!strcmp(v, "2026-01-01")); g_free(v);
    v = scalar_text(live, "SELECT schedule_type FROM series WHERE id='s-live-1'");
    assert(!strcmp(v, "weekly")); g_free(v);
    assert(scalar(live, "SELECT schedule_day_of_week FROM series WHERE id='s-live-1'") == 1);
    v = scalar_text(live, "SELECT created_at FROM series WHERE id='s-live-1'");
    assert(!strcmp(v, "2025-12-01T00:00:00Z")); g_free(v);
    v = scalar_text(live, "SELECT updated_at FROM series WHERE id='s-live-1'");
    assert(!strcmp(v, "2026-03-01T00:00:00Z")); g_free(v);
    assert(scalar(live, "SELECT COUNT(*) FROM series_genres WHERE series_id='s-live-1'") == 1);
    v = scalar_text(live, "SELECT genre_id FROM series_genres WHERE series_id='s-live-1'");
    assert(!strcmp(v, "g-live-1")); g_free(v);
    assert(scalar(live, "SELECT COUNT(*) FROM series_publishers WHERE series_id='s-live-1'") == 1);
    v = scalar_text(live, "SELECT publisher_id FROM series_publishers WHERE series_id='s-live-1' "
                          "ORDER BY position LIMIT 1");
    assert(!strcmp(v, "p-live-1")); g_free(v);
    assert(scalar(live, "SELECT COUNT(*) FROM reading_log WHERE series_id='s-live-1'") == 2);
    assert(scalar(live, "SELECT COUNT(*) FROM reading_log WHERE series_id='s-live-1' "
                        "AND reading_date='2026-02-02'") == 1);

    /* normalized title (casefold/whitespace/NFKC) + same type matches live series */
    v = scalar_text(live, "SELECT title FROM series WHERE id='s-live-3'");
    assert(!strcmp(v, "Foo Bar")); g_free(v);
    assert(scalar(live, "SELECT episodes_read FROM series WHERE id='s-live-3'") == 4);
    v = scalar_text(live, "SELECT url FROM series WHERE id='s-live-3'");
    assert(!strcmp(v, "http://imp-beta")); g_free(v);
    v = scalar_text(live, "SELECT cover FROM series WHERE id='s-live-3'");
    assert(!strcmp(v, "imp-beta.jpg")); g_free(v);
    v = scalar_text(live, "SELECT created_at FROM series WHERE id='s-live-3'");
    assert(!strcmp(v, "2019-01-01T00:00:00Z")); g_free(v);
    v = scalar_text(live, "SELECT updated_at FROM series WHERE id='s-live-3'");
    assert(!strcmp(v, "2026-01-05T00:00:00Z")); g_free(v);
    assert(scalar(live, "SELECT COUNT(*) FROM reading_log WHERE series_id='s-live-3'") == 2);

    /* different type stays separate */
    assert(scalar(live, "SELECT episodes_read FROM series WHERE id='s-live-4'") == 7);
    v = scalar_text(live, "SELECT title FROM series WHERE id='s-live-4'");
    assert(!strcmp(v, "Foo Bar")); g_free(v);
    /* live-only series untouched */
    assert(scalar(live, "SELECT episodes_read FROM series WHERE id='s-live-2'") == 0);

    /* new series added with remapped links + log */
    v = scalar_text(live, "SELECT title FROM series WHERE id='s-imp-new'");
    assert(!strcmp(v, "Gamma")); g_free(v);
    assert(scalar(live, "SELECT schedule_week_of_month FROM series WHERE id='s-imp-new'") == 3);
    v = scalar_text(live, "SELECT genre_id FROM series_genres WHERE series_id='s-imp-new'");
    assert(!strcmp(v, "g-imp-new")); g_free(v);
    v = scalar_text(live, "SELECT publisher_id FROM series_publishers WHERE series_id='s-imp-new'");
    assert(!strcmp(v, "p-live-2")); g_free(v);
    assert(scalar(live, "SELECT COUNT(*) FROM reading_log WHERE series_id='s-imp-new'") == 2);

    /* taxonomy name match (NOCASE), id collision reallocated, icons filled only when empty */
    assert(scalar(live, "SELECT COUNT(*) FROM genres") == 4);
    v = scalar_text(live, "SELECT id FROM genres WHERE name='Collide'");
    assert(v && *v && strcmp(v, "g-live-2") != 0); g_free(v);
    assert(scalar(live, "SELECT COUNT(*) FROM genres WHERE name='LiveOnly'") == 1);
    assert(scalar(live, "SELECT COUNT(*) FROM publishers") == 4);
    v = scalar_text(live, "SELECT icon FROM publishers WHERE name='puba'");
    assert(!strcmp(v, "live.png")); g_free(v);
    v = scalar_text(live, "SELECT icon FROM publishers WHERE name='SameName'");
    assert(!strcmp(v, "live-icon.png")); g_free(v);
    v = scalar_text(live, "SELECT icon FROM publishers WHERE name='BlankIcon'");
    assert(!strcmp(v, "filled.png")); g_free(v);

    /* second merge is a no-op */
    MergeStats st2 = {0};
    assert(dataio_merge_from(live, src_path, &st2, &err));
    assert(st2.series_added == 0 && st2.series_updated == 0 && st2.series_unchanged == 4);
    assert(st2.genres_added == 0 && st2.publishers_added == 0 && st2.reading_dates_added == 0);
    assert(scalar(live, "SELECT COUNT(*) FROM series") == 5);
    assert(scalar(live, "SELECT COUNT(*) FROM genres") == 4);
    assert(scalar(live, "SELECT COUNT(*) FROM publishers") == 4);

    /* pre-import backups exist */
    {
      int baks = 0;
      GDir *gd = g_dir_open(mdir, 0, NULL);
      const char *fn;
      while (gd && (fn = g_dir_read_name(gd)))
        if (strstr(fn, ".pre-import-") && g_str_has_suffix(fn, ".bak")) baks++;
      if (gd) g_dir_close(gd);
      assert(baks >= 1);
    }

    /* corrupt merge rejected, live intact */
    g_file_set_contents(bad2, "not a sqlite file", -1, NULL);
    MergeStats st3 = {0};
    err = NULL;
    assert(!dataio_merge_from(live, bad2, &st3, &err) && err);
    g_free(err); err = NULL;
    assert(scalar(live, "SELECT COUNT(*) FROM series") == 5);

    /* merge into empty DB adds everything */
    Db *fresh = db_open_path(fresh_path);
    assert(fresh && db_handle(fresh));
    MergeStats st4 = {0};
    assert(dataio_merge_from(fresh, src_path, &st4, &err));
    /* the two same-normalized-title manga rows in src merge into one */
    assert(st4.series_added == 4 && st4.series_updated == 1 && st4.series_unchanged == 0);
    assert(st4.genres_added == 3 && st4.publishers_added == 4);
    assert(st4.reading_dates_added == 6);
    assert(scalar(fresh, "SELECT COUNT(*) FROM series") == 4);
    assert(scalar(fresh, "SELECT COUNT(*) FROM series WHERE title IN ('  foo   bar ','ＦＯＯ　ＢＡＲ')") == 1);
    assert(scalar(fresh, "SELECT episodes_read FROM series WHERE title IN ('  foo   bar ','ＦＯＯ　ＢＡＲ')") == 4);
    assert(scalar(fresh, "SELECT episodes_read FROM series WHERE id='s-live-1'") == 8);
    assert(scalar(fresh, "SELECT COUNT(*) FROM series_genres WHERE series_id='s-live-1'") == 1);
    assert(scalar(fresh, "SELECT COUNT(*) FROM reading_log WHERE series_id='s-live-1'") == 2);

    db_close(fresh);
    db_close(live);
    db_close(src);
    g_free(bad2); g_free(fresh_path); g_free(src_path); g_free(live_path); g_free(mdir);
  }

  g_free(gid); g_free(id); g_free(dbpath); g_free(export_path); g_free(bad); g_free(dir);
  db_close(db);
  printf("native db tests: PASS\n");
  return 0;
}
