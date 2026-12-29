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

  /* series create with junctions + reading log */
  JsonObject *params = obj_from("{\"title\":\"C Test\",\"type\":\"manga\",\"status\":\"ongoing\","
                                "\"schedule_type\":\"weekly\",\"schedule_day_of_week\":2,"
                                "\"reading_dates\":[\"2026-12-22\"]}");
  /* inject genre id */
  JsonArray *ga = json_array_new();
  json_array_add_string_element(ga, gid);
  json_object_set_array_member(params, "genre_ids", ga);
  char *params_json = NULL;
  JsonNode *created = series_create_json(db, params, &err);
  assert(created && !err);
  assert(!strcmp(series_title(created), "C Test"));
  char *id = g_strdup(ju_get_string(json_object_get_object_member(json_node_get_object(created), "series"), "id", ""));
  assert(*id);
  json_node_free(created);
  json_object_unref(params);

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

  g_free(gid); g_free(id); g_free(dbpath); g_free(export_path); g_free(bad); g_free(dir);
  db_close(db);
  printf("native db tests: PASS\n");
  return 0;
}
