#include "db.h"
#include <gio/gio.h>
#include <time.h>
#include <stdlib.h>
#include <string.h>

struct Db {
  sqlite3 *handle;
  char *path;
  char *assets_dir;
};

static const char *SCHEMA_SQL =
  "CREATE TABLE IF NOT EXISTS series ("
  "  id TEXT PRIMARY KEY,"
  "  title TEXT NOT NULL CHECK (length(trim(title)) > 0),"
  "  type TEXT NOT NULL CHECK (type IN ('manga','light_novel')),"
  "  url TEXT NOT NULL DEFAULT '',"
  "  cover TEXT NOT NULL DEFAULT '',"
  "  episodes_read INTEGER NOT NULL DEFAULT 0 CHECK (episodes_read >= 0),"
  "  status TEXT NOT NULL DEFAULT 'ongoing' CHECK (status IN ('ongoing','paused','completed')),"
  "  last_release_date TEXT CHECK (last_release_date IS NULL OR date(last_release_date) IS NOT NULL),"
  "  schedule_type TEXT NOT NULL DEFAULT 'irregular'"
  "    CHECK (schedule_type IN ('daily','weekly','biweekly','monthly_weekday','irregular')),"
  "  schedule_day_of_week INTEGER CHECK (schedule_day_of_week BETWEEN 0 AND 6),"
  "  schedule_week_of_month INTEGER CHECK (schedule_week_of_month BETWEEN 1 AND 4),"
  "  created_at TEXT NOT NULL,"
  "  updated_at TEXT NOT NULL,"
  "  CHECK (schedule_type NOT IN ('weekly','biweekly','monthly_weekday') OR schedule_day_of_week IS NOT NULL),"
  "  CHECK (schedule_type <> 'monthly_weekday' OR schedule_week_of_month IS NOT NULL)"
  ");"
  "CREATE TABLE IF NOT EXISTS genres (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);"
  "CREATE TABLE IF NOT EXISTS publishers (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, icon TEXT NOT NULL DEFAULT '');"
  "CREATE TABLE IF NOT EXISTS series_genres ("
  "  series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,"
  "  genre_id TEXT NOT NULL REFERENCES genres(id) ON DELETE RESTRICT,"
  "  position INTEGER NOT NULL, PRIMARY KEY (series_id, position));"
  "CREATE TABLE IF NOT EXISTS series_publishers ("
  "  series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,"
  "  publisher_id TEXT NOT NULL REFERENCES publishers(id) ON DELETE CASCADE,"
  "  position INTEGER NOT NULL, PRIMARY KEY (series_id, position));"
  "CREATE TABLE IF NOT EXISTS reading_log ("
  "  series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,"
  "  reading_date TEXT NOT NULL, PRIMARY KEY (series_id, reading_date));"
  "CREATE INDEX IF NOT EXISTS idx_series_status ON series(status);"
  "CREATE INDEX IF NOT EXISTS idx_series_type ON series(type);"
  "CREATE INDEX IF NOT EXISTS idx_series_genres_genre ON series_genres(genre_id);"
  "CREATE INDEX IF NOT EXISTS idx_series_publishers_pub ON series_publishers(publisher_id);"
  "CREATE INDEX IF NOT EXISTS idx_reading_log_date ON reading_log(reading_date);";

static gboolean copy_file_if_exists(const char *src, const char *dst) {
  GFile *s = g_file_new_for_path(src);
  GFile *d = g_file_new_for_path(dst);
  GError *err = NULL;
  gboolean ok = g_file_copy(s, d, G_FILE_COPY_OVERWRITE, NULL, NULL, NULL, &err);
  if (!ok) g_printerr("import copy %s: %s\n", src, err ? err->message : "?");
  g_clear_error(&err);
  g_object_unref(s); g_object_unref(d);
  return ok;
}

static char *app_db_path(void) {
  const char *xdg = g_get_user_data_dir(); /* XDG_DATA_HOME or ~/.local/share */
  char *dir = g_build_filename(xdg, "reading-manager", NULL);
  g_mkdir_with_parents(dir, 0755);
  char *path = g_build_filename(dir, "yoyomi.db", NULL);
  g_free(dir);
  return path;
}

static void first_run_import(const char *dst) {
  if (g_file_test(dst, G_FILE_TEST_EXISTS)) return;
  if (!g_file_test("yoyomi.db", G_FILE_TEST_EXISTS)) return;
  g_print("first run: importing ./yoyomi.db -> %s\n", dst);
  copy_file_if_exists("yoyomi.db", dst);
  copy_file_if_exists("yoyomi.db-wal", g_strconcat(dst, "-wal", NULL));
  copy_file_if_exists("yoyomi.db-shm", g_strconcat(dst, "-shm", NULL));
}

Db *db_open_path(const char *path) {
  Db *db = g_new0(Db, 1);
  db->path = g_strdup(path);
  if (sqlite3_open(path, &db->handle) != SQLITE_OK) {
    g_printerr("sqlite open failed: %s\n", db->handle ? sqlite3_errmsg(db->handle) : "?");
    return db;
  }
  sqlite3_busy_timeout(db->handle, 5000);
  char *err = NULL;
  sqlite3_exec(db->handle,
    "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;", NULL, NULL, &err);
  if (err) { g_printerr("pragma: %s\n", err); sqlite3_free(err); }
  /* Migration: tags/series_tags -> publishers/series_publishers (+icon). */
  {
    sqlite3_stmt *qst;
    int has_tags = 0, has_pubs = 0;
    sqlite3_prepare_v2(db->handle, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='tags'", -1, &qst, NULL);
    has_tags = sqlite3_step(qst) == SQLITE_ROW; sqlite3_finalize(qst);
    sqlite3_prepare_v2(db->handle, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='publishers'", -1, &qst, NULL);
    has_pubs = sqlite3_step(qst) == SQLITE_ROW; sqlite3_finalize(qst);
    if (has_tags && !has_pubs) {
      char *merr = NULL;
      sqlite3_exec(db->handle,
        "BEGIN;"
        "DROP INDEX IF EXISTS idx_series_tags_tag;"
        "ALTER TABLE tags RENAME TO publishers;"
        "ALTER TABLE series_tags RENAME TO series_publishers;"
        "ALTER TABLE series_publishers RENAME COLUMN tag_id TO publisher_id;"
        "COMMIT;", NULL, NULL, &merr);
      if (merr) { g_printerr("publishers migration: %s\n", merr); sqlite3_free(merr); }
    }
    if (has_pubs || has_tags) {
      sqlite3_prepare_v2(db->handle, "PRAGMA table_info(publishers)", -1, &qst, NULL);
      int has_icon = 0;
      while (sqlite3_step(qst) == SQLITE_ROW) {
        const char *cn = (const char *)sqlite3_column_text(qst, 1);
        if (cn && !strcmp(cn, "icon")) has_icon = 1;
      }
      sqlite3_finalize(qst);
      if (!has_icon) sqlite3_exec(db->handle,
        "ALTER TABLE publishers ADD COLUMN icon TEXT NOT NULL DEFAULT ''", NULL, NULL, NULL);
    }
  }
  if (sqlite3_exec(db->handle, SCHEMA_SQL, NULL, NULL, &err) != SQLITE_OK) {
    g_printerr("schema: %s\n", err ? err : "?");
    sqlite3_free(err);
  }
  /* One publisher per series: keep the lowest-position publisher for legacy
     rows, then enforce it with a unique index. */
  {
    sqlite3_stmt *qst;
    int has_one = 0;
    if (sqlite3_prepare_v2(db->handle,
        "SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_series_publishers_one'",
        -1, &qst, NULL) == SQLITE_OK) {
      has_one = sqlite3_step(qst) == SQLITE_ROW;
      sqlite3_finalize(qst);
    }
    if (!has_one) {
      char *merr = NULL;
      sqlite3_exec(db->handle,
        "BEGIN;"
        "DELETE FROM series_publishers WHERE (series_id, position) NOT IN "
          "(SELECT series_id, MIN(position) FROM series_publishers GROUP BY series_id);"
        "CREATE UNIQUE INDEX idx_series_publishers_one ON series_publishers(series_id);"
        "COMMIT;", NULL, NULL, &merr);
      if (merr) { g_printerr("publisher uniqueness migration: %s\n", merr); sqlite3_free(merr); }
    }
  }
  /* assets dir = <db dir>/assets/publishers; copy bundled logos + backfill icons */
  {
    char *dir = g_path_get_dirname(path);
    db->assets_dir = g_build_filename(dir, "assets", "publishers", NULL);
    g_free(dir);
    g_mkdir_with_parents(db->assets_dir, 0755);
    static const char *KNOWN[][2] = {
      {"HERO's Web", "heros-web.png"}, {"pixivコミック", "pixiv.png"}, {"ReadRealm", "readrealm.png"},
      {"なろう", "narou.png"}, {"アルファポリス", "alphapolis.png"}, {"カクヨム", "kakuyomu.png"},
      {"カドコミ", "kadocomi.png"}, {"コミックDAYS", "comic-days.png"}, {"コミックガルド", "comic-gardo.png"},
      {"コミックトレイル", "comic-trail.png"}, {"コロナEX", "corona-ex.png"}, {"サンデーうぇぶり", "sunday-webry.png"},
      {"チャンピオンクロス", "champion-cross.png"}, {"マガポケ", "magapoke.png"}, {"ヤンジャン＋", "yanjan-plus.png"},
      {"ヤンチャンWEB", "yanchan-web.png"}, {"ヤンマガWEB", "yanmaga-web.png"}, {"漫画UP!", "manga-up.png"}, {"竹コミ", "takecomic.png"}
    };
    sqlite3 *sq = db->handle;
    /* only when publishers table exists */
    sqlite3_stmt *chk;
    sqlite3_prepare_v2(sq, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='publishers'", -1, &chk, NULL);
    if (sqlite3_step(chk) == SQLITE_ROW) {
      sqlite3_finalize(chk);
      sqlite3_stmt *upd;
      sqlite3_prepare_v2(sq, "UPDATE publishers SET icon=? WHERE name=? AND icon=''", -1, &upd, NULL);
      for (guint i = 0; i < G_N_ELEMENTS(KNOWN); i++) {
        char *rpath = g_strdup_printf("/app/assets/publishers/%s", KNOWN[i][1]);
        GBytes *bytes = g_resources_lookup_data(rpath, G_RESOURCE_LOOKUP_FLAGS_NONE, NULL);
        if (bytes) {
          char *dst = g_build_filename(db->assets_dir, KNOWN[i][1], NULL);
          if (!g_file_test(dst, G_FILE_TEST_EXISTS))
            g_file_set_contents(dst, g_bytes_get_data(bytes, NULL), g_bytes_get_size(bytes), NULL);
          g_free(dst);
          g_bytes_unref(bytes);
          sqlite3_bind_text(upd, 1, KNOWN[i][1], -1, SQLITE_TRANSIENT);
          sqlite3_bind_text(upd, 2, KNOWN[i][0], -1, SQLITE_TRANSIENT);
          sqlite3_step(upd);
          sqlite3_reset(upd); sqlite3_clear_bindings(upd);
        }
        g_free(rpath);
      }
      sqlite3_finalize(upd);
    } else sqlite3_finalize(chk);
  }
  return db;
}

Db *db_open_app_home(void) {
  char *path = app_db_path();
  first_run_import(path);
  Db *db = db_open_path(path);
  g_free(path);
  return db;
}

void db_close(Db *db) {
  if (!db) return;
  if (db->handle) sqlite3_close(db->handle);
  g_free(db->path);
  g_free(db->assets_dir);
  g_free(db);
}

void db_reopen(Db *db) {
  char *path = g_strdup(db->path);
  if (db->handle) sqlite3_close(db->handle);
  db->handle = NULL;
  sqlite3_open(path, &db->handle);
  sqlite3_busy_timeout(db->handle, 5000);
  sqlite3_exec(db->handle, "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;", NULL, NULL, NULL);
  g_free(path);
}

void db_detach_handle(Db *db) {
  if (db && db->handle) { sqlite3_close(db->handle); db->handle = NULL; }
}

sqlite3 *db_handle(Db *db) { return db ? db->handle : NULL; }
const char *db_file_path(Db *db) { return db ? db->path : NULL; }
const char *db_assets_dir(Db *db) { return db ? db->assets_dir : NULL; }

static void to_base36(uint64_t v, char *buf, size_t bufsz) {
  const char *digits = "0123456789abcdefghijklmnopqrstuvwxyz";
  char tmp[32]; int n = 0;
  if (v == 0) tmp[n++] = '0';
  while (v && n < (int)sizeof(tmp)) { tmp[n++] = digits[v % 36]; v /= 36; }
  size_t out = 0;
  while (n > 0 && out + 1 < bufsz) buf[out++] = tmp[--n];
  buf[out] = '\0';
}

char *db_new_uid(void) {
  static int seeded = 0;
  if (!seeded) { srand((unsigned)(time(NULL) ^ getpid())); seeded = 1; }
  uint64_t ms = (uint64_t)(g_get_real_time() / 1000);
  char a[32], b[32];
  to_base36(ms, a, sizeof(a));
  uint64_t r = ((uint64_t)rand() << 32) | (uint32_t)rand();
  to_base36(r, b, sizeof(b));
  /* keep suffix short like the JS version (substring(2,11)) */
  char *res = g_strdup_printf("%s%s", a, b + (strlen(b) > 9 ? strlen(b) - 9 : 0));
  return res;
}
