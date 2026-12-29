#include "dataio.h"
#include <gio/gio.h>
#include <sqlite3.h>
#include <string.h>
#include <unistd.h>

static gboolean copy_plain(const char *src, const char *dst, char **err_out) {
  GFile *s = g_file_new_for_path(src);
  GFile *d = g_file_new_for_path(dst);
  GError *err = NULL;
  gboolean ok = g_file_copy(s, d, G_FILE_COPY_OVERWRITE, NULL, NULL, NULL, &err);
  if (!ok) *err_out = g_strdup(err ? err->message : "copy failed");
  g_clear_error(&err);
  g_object_unref(s); g_object_unref(d);
  return ok;
}

gboolean dataio_export_to(Db *db, const char *path, char **err_out) {
  sqlite3 *dst = NULL;
  if (sqlite3_open(path, &dst) != SQLITE_OK) {
    *err_out = g_strdup(dst ? sqlite3_errmsg(dst) : "cannot open export target");
    if (dst) sqlite3_close(dst);
    return FALSE;
  }
  sqlite3_backup *b = sqlite3_backup_init(dst, "main", db_handle(db), "main");
  if (!b) { *err_out = g_strdup(sqlite3_errmsg(dst)); sqlite3_close(dst); return FALSE; }
  int rc = sqlite3_backup_step(b, -1);
  sqlite3_backup_finish(b);
  sqlite3_close(dst);
  if (rc != SQLITE_DONE) { *err_out = g_strdup("backup step failed"); return FALSE; }
  return TRUE;
}

static gboolean validate_db_file(const char *path, char **err_out) {
  sqlite3 *sq = NULL;
  if (sqlite3_open_v2(path, &sq, SQLITE_OPEN_READONLY, NULL) != SQLITE_OK) {
    *err_out = g_strdup(sq ? sqlite3_errmsg(sq) : "cannot open file as sqlite db");
    if (sq) sqlite3_close(sq);
    return FALSE;
  }
  sqlite3_stmt *st;
  const char *check = "PRAGMA integrity_check";
  sqlite3_prepare_v2(sq, check, -1, &st, NULL);
  gboolean ok = FALSE;
  if (sqlite3_step(st) == SQLITE_ROW) {
    const char *v = (const char *)sqlite3_column_text(st, 0);
    ok = v && !strcmp(v, "ok");
    if (!ok) *err_out = g_strdup_printf("integrity_check: %s", v ? v : "?");
  }
  sqlite3_finalize(st);
  if (!ok) { sqlite3_close(sq); return FALSE; }

  const char *need[] = {"series", "genres", "publishers", "series_genres", "series_publishers", "reading_log"};
  for (guint i = 0; i < G_N_ELEMENTS(need); i++) {
    sqlite3_prepare_v2(sq, "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?", -1, &st, NULL);
    sqlite3_bind_text(st, 1, need[i], -1, SQLITE_TRANSIENT);
    int found = (sqlite3_step(st) == SQLITE_ROW && sqlite3_column_int(st, 0) == 1);
    sqlite3_finalize(st);
    if (!found) { *err_out = g_strdup_printf("missing table: %s", need[i]); sqlite3_close(sq); return FALSE; }
  }
  sqlite3_prepare_v2(sq, "PRAGMA foreign_key_check", -1, &st, NULL);
  int dirty = (sqlite3_step(st) == SQLITE_ROW);
  sqlite3_finalize(st);
  sqlite3_close(sq);
  if (dirty) { *err_out = g_strdup("foreign_key_check failed"); return FALSE; }
  return TRUE;
}

gboolean dataio_import_from(Db *db, const char *path, char **err_out, long long *count_out) {
  const char *live = db_file_path(db);
  char *tmp = g_strdup_printf("%s.import-tmp-%d", live, (int)getpid());
  if (!copy_plain(path, tmp, err_out)) { g_free(tmp); return FALSE; }
  if (!validate_db_file(tmp, err_out)) {
    unlink(tmp); g_free(tmp); return FALSE;
  }
  sqlite3_exec(db_handle(db), "PRAGMA wal_checkpoint(TRUNCATE)", NULL, NULL, NULL);
  db_detach_handle(db);
  /* remove stale WAL sidecars so they are not replayed onto the imported file */
  char *wal = g_strconcat(live, "-wal", NULL);
  char *shm = g_strconcat(live, "-shm", NULL);
  unlink(wal); unlink(shm);
  g_free(wal); g_free(shm);
  GDateTime *now = g_date_time_new_now_local();
  char *stamp = g_date_time_format(now, "%Y%m%d-%H%M%S");
  char *bak = g_strdup_printf("%s.pre-import-%s.bak", live, stamp);
  g_date_time_unref(now); g_free(stamp);

  gboolean ok = copy_plain(live, bak, err_out);
  if (ok) ok = copy_plain(tmp, live, err_out);
  g_free(bak);
  unlink(tmp);
  g_free(tmp);
  if (!ok) { db_reopen(db); return FALSE; }
  db_reopen(db);
  if (count_out) {
    sqlite3_stmt *st;
    sqlite3_prepare_v2(db_handle(db), "SELECT COUNT(*) FROM series", -1, &st, NULL);
    *count_out = (sqlite3_step(st) == SQLITE_ROW) ? sqlite3_column_int64(st, 0) : 0;
    sqlite3_finalize(st);
  }
  return TRUE;
}
