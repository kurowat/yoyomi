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

/* Copy a SQLite DB file (including uncheckpointed WAL frames) to dst via the
   backup API. dst is unlinked first. Rejects non-SQLite sources. */
static gboolean copy_db_file(const char *src, const char *dst, char **err_out) {
  unlink(dst);
  sqlite3 *s = NULL, *d = NULL;
  if (sqlite3_open_v2(src, &s, SQLITE_OPEN_READONLY, NULL) != SQLITE_OK) {
    if (err_out) *err_out = g_strdup(s ? sqlite3_errmsg(s) : "cannot open source db");
    if (s) sqlite3_close(s);
    return FALSE;
  }
  if (sqlite3_open(dst, &d) != SQLITE_OK) {
    if (err_out) *err_out = g_strdup(d ? sqlite3_errmsg(d) : "cannot open temp db");
    sqlite3_close(s);
    if (d) sqlite3_close(d);
    return FALSE;
  }
  sqlite3_backup *b = sqlite3_backup_init(d, "main", s, "main");
  if (!b) {
    if (err_out) *err_out = g_strdup(sqlite3_errmsg(d));
    sqlite3_close(d);
    sqlite3_close(s);
    return FALSE;
  }
  int rc = sqlite3_backup_step(b, -1);
  sqlite3_backup_finish(b);
  sqlite3_close(d);
  sqlite3_close(s);
  if (rc != SQLITE_DONE) {
    if (err_out) *err_out = g_strdup("source is not a valid sqlite database");
    unlink(dst);
    return FALSE;
  }
  return TRUE;
}

/* ---- publisher icon assets bundled in export files ---- */

typedef GHashTable AssetMap; /* filename -> GBytes */

static AssetMap *asset_map_new(void) {
  return g_hash_table_new_full(g_str_hash, g_str_equal, g_free, (GDestroyNotify)g_bytes_unref);
}

static gboolean safe_asset_name(const char *name) {
  if (!name || !*name) return FALSE;
  if (!strcmp(name, ".") || !strcmp(name, "..")) return FALSE;
  if (strchr(name, '/') || strchr(name, '\\')) return FALSE;
  return TRUE;
}

static void asset_map_read_file(AssetMap *map, const char *dir, const char *name) {
  if (!safe_asset_name(name) || g_hash_table_contains(map, name)) return;
  char *p = g_build_filename(dir, name, NULL);
  char *contents = NULL;
  gsize len = 0;
  if (g_file_get_contents(p, &contents, &len, NULL))
    g_hash_table_insert(map, g_strdup(name), g_bytes_new_take(contents, len));
  g_free(p);
}

/* Read refs' icon blobs from _export_assets (if present) and drop the table
   from source_db so it is never carried into the live schema. */
static AssetMap *take_embedded_assets(const char *source_db) {
  AssetMap *map = asset_map_new();
  sqlite3 *sq = NULL;
  if (sqlite3_open_v2(source_db, &sq, SQLITE_OPEN_READWRITE, NULL) != SQLITE_OK) {
    if (sq) sqlite3_close(sq);
    return map;
  }
  sqlite3_stmt *st = NULL;
  gboolean has = FALSE;
  if (sqlite3_prepare_v2(sq, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='_export_assets'", -1, &st, NULL) == SQLITE_OK) {
    has = sqlite3_step(st) == SQLITE_ROW;
    sqlite3_finalize(st);
    st = NULL;
  }
  if (has) {
    if (sqlite3_prepare_v2(sq, "SELECT name, data FROM _export_assets", -1, &st, NULL) == SQLITE_OK) {
      while (sqlite3_step(st) == SQLITE_ROW) {
        const char *name = (const char *)sqlite3_column_text(st, 0);
        const void *blob = sqlite3_column_blob(st, 1);
        int len = sqlite3_column_bytes(st, 1);
        if (safe_asset_name(name) && blob && len > 0)
          g_hash_table_replace(map, g_strdup(name), g_bytes_new(blob, (gsize)len));
      }
      sqlite3_finalize(st);
    }
    sqlite3_exec(sq, "DROP TABLE IF EXISTS _export_assets", NULL, NULL, NULL);
  }
  sqlite3_close(sq);
  return map;
}

/* Raw DB picked directly: look for <picked dir>/assets/publishers/<icon>. */
static void collect_sibling_assets(const char *picked_path, const char *source_db, AssetMap *map) {
  char *dir = g_path_get_dirname(picked_path);
  char *assets = g_build_filename(dir, "assets", "publishers", NULL);
  if (g_file_test(assets, G_FILE_TEST_IS_DIR)) {
    sqlite3 *sq = NULL;
    if (sqlite3_open_v2(source_db, &sq, SQLITE_OPEN_READONLY, NULL) == SQLITE_OK) {
      sqlite3_stmt *st = NULL;
      if (sqlite3_prepare_v2(sq, "SELECT DISTINCT icon FROM publishers WHERE icon <> ''", -1, &st, NULL) == SQLITE_OK) {
        while (sqlite3_step(st) == SQLITE_ROW) {
          const char *icon = (const char *)sqlite3_column_text(st, 0);
          if (icon) asset_map_read_file(map, assets, icon);
        }
        sqlite3_finalize(st);
      }
      sqlite3_close(sq);
    }
  }
  g_free(assets);
  g_free(dir);
}

static gboolean write_assets(Db *db, AssetMap *map, gboolean overwrite, char **err_out) {
  if (!map || g_hash_table_size(map) == 0) return TRUE;
  const char *dir = db_assets_dir(db);
  g_mkdir_with_parents(dir, 0755);
  GHashTableIter it;
  gpointer k, v;
  g_hash_table_iter_init(&it, map);
  while (g_hash_table_iter_next(&it, &k, &v)) {
    const char *name = k;
    if (!safe_asset_name(name)) continue;
    char *dst = g_build_filename(dir, name, NULL);
    if (!overwrite && g_file_test(dst, G_FILE_TEST_EXISTS)) { g_free(dst); continue; }
    gsize len = 0;
    const void *data = g_bytes_get_data((GBytes *)v, &len);
    GError *gerr = NULL;
    gboolean ok = g_file_set_contents(dst, data, (gssize)len, &gerr);
    if (!ok) {
      if (err_out && !*err_out)
        *err_out = g_strdup_printf("write icon %s: %s", name, gerr ? gerr->message : "?");
      g_clear_error(&gerr);
      g_free(dst);
      return FALSE;
    }
    g_free(dst);
  }
  return TRUE;
}

/* Collect icon blobs referenced by the live DB's publishers into an export copy. */
static gboolean write_embedded_assets(Db *db, sqlite3 *dst, char **err_out) {
  char *sqerr = NULL;
  if (sqlite3_exec(dst,
      "DROP TABLE IF EXISTS _export_assets;"
      "CREATE TABLE _export_assets (name TEXT PRIMARY KEY, data BLOB NOT NULL);",
      NULL, NULL, &sqerr) != SQLITE_OK) {
    if (err_out) *err_out = g_strdup_printf("export assets: %s", sqerr ? sqerr : sqlite3_errmsg(dst));
    sqlite3_free(sqerr);
    return FALSE;
  }
  sqlite3_stmt *sel = NULL, *ins = NULL;
  gboolean ok = FALSE;
  if (sqlite3_prepare_v2(db_handle(db), "SELECT DISTINCT icon FROM publishers WHERE icon <> ''", -1, &sel, NULL) != SQLITE_OK ||
      sqlite3_prepare_v2(dst, "INSERT OR REPLACE INTO _export_assets (name, data) VALUES (?1, ?2)", -1, &ins, NULL) != SQLITE_OK) {
    if (err_out) *err_out = g_strdup_printf("export assets prepare: %s", sqlite3_errmsg(dst));
    goto done;
  }
  int rc;
  while ((rc = sqlite3_step(sel)) == SQLITE_ROW) {
    const char *icon = (const char *)sqlite3_column_text(sel, 0);
    if (!safe_asset_name(icon)) continue;
    char *p = g_build_filename(db_assets_dir(db), icon, NULL);
    char *contents = NULL;
    gsize len = 0;
    if (g_file_get_contents(p, &contents, &len, NULL)) {
      sqlite3_bind_text(ins, 1, icon, -1, SQLITE_TRANSIENT);
      sqlite3_bind_blob(ins, 2, contents, (int)len, SQLITE_TRANSIENT);
      int irc = sqlite3_step(ins);
      sqlite3_reset(ins);
      sqlite3_clear_bindings(ins);
      g_free(contents);
      if (irc != SQLITE_DONE) {
        if (err_out) *err_out = g_strdup_printf("export assets insert: %s", sqlite3_errmsg(dst));
        g_free(p);
        goto done;
      }
    }
    g_free(p);
  }
  if (rc != SQLITE_DONE) {
    if (err_out) *err_out = g_strdup_printf("export assets scan: %s", sqlite3_errmsg(db_handle(db)));
    goto done;
  }
  ok = TRUE;
done:
  sqlite3_finalize(sel);
  sqlite3_finalize(ins);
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
  if (rc != SQLITE_DONE) { sqlite3_close(dst); *err_out = g_strdup("backup step failed"); return FALSE; }
  gboolean ok = write_embedded_assets(db, dst, err_out);
  sqlite3_close(dst);
  return ok;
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

/* Legacy DBs may have several publishers per series. Keep the lowest-position
   row and enforce one publisher per series on the imported copy. */
static gboolean normalize_publisher_links(const char *path, char **err_out) {
  sqlite3 *sq = NULL;
  if (sqlite3_open_v2(path, &sq, SQLITE_OPEN_READWRITE, NULL) != SQLITE_OK) {
    if (err_out) *err_out = g_strdup(sq ? sqlite3_errmsg(sq) : "cannot open import db");
    if (sq) sqlite3_close(sq);
    return FALSE;
  }
  sqlite3_busy_timeout(sq, 5000);
  char *err = NULL;
  gboolean ok = sqlite3_exec(sq,
    "BEGIN;"
    "DELETE FROM series_publishers WHERE (series_id, position) NOT IN "
      "(SELECT series_id, MIN(position) FROM series_publishers GROUP BY series_id);"
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_series_publishers_one ON series_publishers(series_id);"
    "COMMIT;", NULL, NULL, &err) == SQLITE_OK;
  if (!ok) {
    if (err_out) *err_out = g_strdup_printf("normalize publishers: %s", err ? err : "?");
    sqlite3_exec(sq, "ROLLBACK", NULL, NULL, NULL);
  }
  if (err) sqlite3_free(err);
  sqlite3_exec(sq, "PRAGMA wal_checkpoint(TRUNCATE)", NULL, NULL, NULL);
  sqlite3_close(sq);
  return ok;
}

/* Back up the live DB, swap in src_path, reopen. src_path is unlinked. */
static gboolean swap_in_file(Db *db, const char *src_path, char **err_out) {
  const char *live = db_file_path(db);
  sqlite3_exec(db_handle(db), "PRAGMA wal_checkpoint(TRUNCATE)", NULL, NULL, NULL);
  db_detach_handle(db);
  /* remove stale WAL sidecars so they are not replayed onto the imported file */
  char *wal = g_strconcat(live, "-wal", NULL);
  char *shm = g_strconcat(live, "-shm", NULL);
  unlink(wal); unlink(shm);
  g_free(wal);
  g_free(shm);
  GDateTime *now = g_date_time_new_now_local();
  char *stamp = g_date_time_format(now, "%Y%m%d-%H%M%S");
  char *bak = g_strdup_printf("%s.pre-import-%s.bak", live, stamp);
  g_date_time_unref(now); g_free(stamp);

  gboolean ok = copy_plain(live, bak, err_out);
  if (ok) ok = copy_plain(src_path, live, err_out);
  g_free(bak);
  unlink(src_path);
  db_reopen(db);
  return ok;
}

gboolean dataio_import_from(Db *db, const char *path, char **err_out, long long *count_out) {
  const char *live = db_file_path(db);
  char *tmp = g_strdup_printf("%s.import-tmp-%d", live, (int)getpid());
  if (!copy_db_file(path, tmp, err_out)) { g_free(tmp); return FALSE; }
  if (!validate_db_file(tmp, err_out)) {
    unlink(tmp); g_free(tmp); return FALSE;
  }
  if (!normalize_publisher_links(tmp, err_out)) {
    unlink(tmp); g_free(tmp); return FALSE;
  }
  AssetMap *assets = take_embedded_assets(tmp);
  collect_sibling_assets(path, tmp, assets);
  gboolean ok = write_assets(db, assets, TRUE, err_out);
  g_hash_table_destroy(assets);
  if (!ok) { unlink(tmp); g_free(tmp); return FALSE; }
  ok = swap_in_file(db, tmp, err_out);
  g_free(tmp);
  if (!ok) return FALSE;
  if (count_out) {
    sqlite3_stmt *st;
    sqlite3_prepare_v2(db_handle(db), "SELECT COUNT(*) FROM series", -1, &st, NULL);
    *count_out = (sqlite3_step(st) == SQLITE_ROW) ? sqlite3_column_int64(st, 0) : 0;
    sqlite3_finalize(st);
  }
  return TRUE;
}

/* ---- merge import ---- */

static const char *ctext(sqlite3_stmt *st, int i) {
  const char *s = (const char *)sqlite3_column_text(st, i);
  return s ? s : "";
}

/* Non-null column -> owned string ("" when NULL). */
static char *ctext0(sqlite3_stmt *st, int i) {
  return g_strdup(ctext(st, i));
}

/* Nullable column -> owned string or NULL. */
static char *ctext_nullable(sqlite3_stmt *st, int i) {
  if (sqlite3_column_type(st, i) == SQLITE_NULL) return NULL;
  return ctext0(st, i);
}

static gboolean table_has_column(sqlite3 *sq, const char *schema, const char *table, const char *col) {
  char *sql = g_strdup_printf("PRAGMA %s.table_info(%s)", schema, table);
  sqlite3_stmt *st = NULL;
  gboolean found = FALSE;
  if (sqlite3_prepare_v2(sq, sql, -1, &st, NULL) == SQLITE_OK) {
    while (sqlite3_step(st) == SQLITE_ROW) {
      const char *cn = (const char *)sqlite3_column_text(st, 1);
      if (cn && !strcmp(cn, col)) { found = TRUE; break; }
    }
  }
  sqlite3_finalize(st);
  g_free(sql);
  return found;
}

static void set_err(char **err_out, const char *ctx, sqlite3 *sq) {
  if (err_out) *err_out = g_strdup_printf("%s: %s", ctx, sqlite3_errmsg(sq));
}

/* Match genres/publishers by name (case-insensitive), remap ids, add missing. */
static gboolean merge_taxonomy(sqlite3 *sq, gboolean publishers, GHashTable *map,
                               long long *added_out, char **err_out) {
  const char *table = publishers ? "publishers" : "genres";
  gboolean has_icon = publishers && table_has_column(sq, "imp", "publishers", "icon");
  char *imp_sql, *find_name_sql, *find_id_sql, *ins_sql, *icon_sql = NULL;
  if (publishers)
    imp_sql = g_strdup(has_icon ? "SELECT id, name, icon FROM imp.publishers"
                                : "SELECT id, name, '' FROM imp.publishers");
  else
    imp_sql = g_strdup("SELECT id, name FROM imp.genres");
  find_name_sql = g_strdup_printf("SELECT id%s FROM main.%s WHERE name = ?1 COLLATE NOCASE",
                                  publishers ? ", icon" : "", table);
  find_id_sql = g_strdup_printf("SELECT 1 FROM main.%s WHERE id = ?1", table);
  ins_sql = publishers
    ? g_strdup("INSERT INTO main.publishers (id, name, icon) VALUES (?1, ?2, ?3)")
    : g_strdup("INSERT INTO main.genres (id, name) VALUES (?1, ?2)");
  if (publishers)
    icon_sql = g_strdup("UPDATE main.publishers SET icon = ?1 WHERE id = ?2 AND icon = ''");

  sqlite3_stmt *imp = NULL, *find_name = NULL, *find_id = NULL, *ins = NULL, *upd_icon = NULL;
  gboolean ok = FALSE;
  if (sqlite3_prepare_v2(sq, imp_sql, -1, &imp, NULL) != SQLITE_OK ||
      sqlite3_prepare_v2(sq, find_name_sql, -1, &find_name, NULL) != SQLITE_OK ||
      sqlite3_prepare_v2(sq, find_id_sql, -1, &find_id, NULL) != SQLITE_OK ||
      sqlite3_prepare_v2(sq, ins_sql, -1, &ins, NULL) != SQLITE_OK ||
      (icon_sql && sqlite3_prepare_v2(sq, icon_sql, -1, &upd_icon, NULL) != SQLITE_OK)) {
    set_err(err_out, "merge taxonomy prepare", sq);
    goto done;
  }
  int rc;
  while ((rc = sqlite3_step(imp)) == SQLITE_ROW) {
    char *iid = ctext0(imp, 0);
    char *name = ctext0(imp, 1);
    char *icon = (publishers && has_icon) ? ctext0(imp, 2) : NULL;
    if (!*iid || !*name) { g_free(iid); g_free(name); g_free(icon); continue; }
    sqlite3_bind_text(find_name, 1, name, -1, SQLITE_TRANSIENT);
    char *live_id = NULL;
    if (sqlite3_step(find_name) == SQLITE_ROW) {
      live_id = ctext0(find_name, 0);
      if (publishers && icon && *icon) {
        const char *live_icon = ctext(find_name, 1);
        if (!*live_icon) {
          sqlite3_bind_text(upd_icon, 1, icon, -1, SQLITE_TRANSIENT);
          sqlite3_bind_text(upd_icon, 2, live_id, -1, SQLITE_TRANSIENT);
          sqlite3_step(upd_icon);
        }
      }
    }
    sqlite3_reset(find_name);
    sqlite3_clear_bindings(find_name);
    if (upd_icon) { sqlite3_reset(upd_icon); sqlite3_clear_bindings(upd_icon); }
    if (!live_id) {
      sqlite3_bind_text(find_id, 1, iid, -1, SQLITE_TRANSIENT);
      gboolean id_taken = (sqlite3_step(find_id) == SQLITE_ROW);
      sqlite3_reset(find_id);
      sqlite3_clear_bindings(find_id);
      live_id = id_taken ? db_new_uid() : g_strdup(iid);
      sqlite3_bind_text(ins, 1, live_id, -1, SQLITE_TRANSIENT);
      sqlite3_bind_text(ins, 2, name, -1, SQLITE_TRANSIENT);
      if (publishers) sqlite3_bind_text(ins, 3, icon ? icon : "", -1, SQLITE_TRANSIENT);
      int irc = sqlite3_step(ins);
      sqlite3_reset(ins);
      sqlite3_clear_bindings(ins);
      if (irc != SQLITE_DONE) {
        set_err(err_out, publishers ? "merge publishers insert" : "merge genres insert", sq);
        g_free(iid); g_free(name); g_free(icon); g_free(live_id);
        goto done;
      }
      (*added_out)++;
    }
    g_hash_table_insert(map, iid, live_id);
    g_free(name);
    g_free(icon);
  }
  if (rc != SQLITE_DONE) {
    set_err(err_out, "merge taxonomy scan", sq);
    goto done;
  }
  ok = TRUE;
done:
  sqlite3_finalize(imp);
  sqlite3_finalize(find_name);
  sqlite3_finalize(find_id);
  sqlite3_finalize(ins);
  sqlite3_finalize(upd_icon);
  g_free(imp_sql);
  g_free(find_name_sql);
  g_free(find_id_sql);
  g_free(ins_sql);
  g_free(icon_sql);
  return ok;
}

static char *norm_title(const char *title) {
  if (!title) return g_strdup("");
  char *nfkc = g_utf8_normalize(title, -1, G_NORMALIZE_NFKC);
  char *folded = g_utf8_casefold(nfkc ? nfkc : title, -1);
  g_free(nfkc);
  GString *out = g_string_new(NULL);
  gboolean pending_space = FALSE;
  for (const char *p = folded; *p; p = g_utf8_next_char(p)) {
    gunichar c = g_utf8_get_char(p);
    if (g_unichar_isspace(c)) {
      if (out->len > 0) pending_space = TRUE;
      continue;
    }
    if (pending_space) { g_string_append_c(out, ' '); pending_space = FALSE; }
    g_string_append_unichar(out, c);
  }
  g_free(folded);
  return g_string_free(out, FALSE);
}

static char *series_key(const char *type, const char *title) {
  char *norm = norm_title(title);
  char *key = g_strdup_printf("%s\x1f%s", type ? type : "", norm);
  g_free(norm);
  return key;
}

static gboolean merge_reading_log(sqlite3 *sq, const char *live_id, const char *imp_id,
                                  long long *added_out, gboolean *changed_out, char **err_out) {
  sqlite3_stmt *sel = NULL, *ins = NULL;
  gboolean ok = FALSE;
  if (sqlite3_prepare_v2(sq, "SELECT reading_date FROM imp.reading_log WHERE series_id = ?1 ORDER BY reading_date", -1, &sel, NULL) != SQLITE_OK ||
      sqlite3_prepare_v2(sq, "INSERT OR IGNORE INTO main.reading_log (series_id, reading_date) VALUES (?1, ?2)", -1, &ins, NULL) != SQLITE_OK) {
    set_err(err_out, "merge reading_log prepare", sq);
    goto done;
  }
  sqlite3_bind_text(sel, 1, imp_id, -1, SQLITE_TRANSIENT);
  int rc;
  while ((rc = sqlite3_step(sel)) == SQLITE_ROW) {
    const char *date = (const char *)sqlite3_column_text(sel, 0);
    if (!date) continue;
    sqlite3_bind_text(ins, 1, live_id, -1, SQLITE_TRANSIENT);
    sqlite3_bind_text(ins, 2, date, -1, SQLITE_TRANSIENT);
    int irc = sqlite3_step(ins);
    int changes = sqlite3_changes(sq);
    sqlite3_reset(ins);
    sqlite3_clear_bindings(ins);
    if (irc != SQLITE_DONE) {
      set_err(err_out, "merge reading_log insert", sq);
      goto done;
    }
    if (changes > 0) {
      (*added_out)++;
      *changed_out = TRUE;
    }
  }
  if (rc != SQLITE_DONE) {
    set_err(err_out, "merge reading_log scan", sq);
    goto done;
  }
  ok = TRUE;
done:
  sqlite3_finalize(sel);
  sqlite3_finalize(ins);
  return ok;
}

/* Keep live links/order; append imported links (remapped) not already present. */
static gboolean merge_links(sqlite3 *sq, gboolean publishers, const char *live_id, const char *imp_id,
                            GHashTable *map, gboolean *changed_out, char **err_out) {
  const char *table = publishers ? "series_publishers" : "series_genres";
  const char *col = publishers ? "publisher_id" : "genre_id";
  char *live_sql = g_strdup_printf("SELECT position, %s FROM main.%s WHERE series_id = ?1 ORDER BY position", col, table);
  char *imp_sql = g_strdup_printf("SELECT %s FROM imp.%s WHERE series_id = ?1 ORDER BY position", col, table);
  char *ins_sql = g_strdup_printf("INSERT INTO main.%s (series_id, %s, position) VALUES (?1, ?2, ?3)", table, col);
  sqlite3_stmt *live_st = NULL, *imp_st = NULL, *ins_st = NULL;
  GHashTable *seen = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, NULL);
  gboolean ok = FALSE;
  long long max_pos = -1;
  if (sqlite3_prepare_v2(sq, live_sql, -1, &live_st, NULL) != SQLITE_OK ||
      sqlite3_prepare_v2(sq, imp_sql, -1, &imp_st, NULL) != SQLITE_OK ||
      sqlite3_prepare_v2(sq, ins_sql, -1, &ins_st, NULL) != SQLITE_OK) {
    set_err(err_out, "merge links prepare", sq);
    goto done;
  }
  sqlite3_bind_text(live_st, 1, live_id, -1, SQLITE_TRANSIENT);
  int rc;
  while ((rc = sqlite3_step(live_st)) == SQLITE_ROW) {
    long long pos = sqlite3_column_int64(live_st, 0);
    const char *lid = (const char *)sqlite3_column_text(live_st, 1);
    if (pos > max_pos) max_pos = pos;
    if (lid) g_hash_table_add(seen, g_strdup(lid));
  }
  if (rc != SQLITE_DONE) { set_err(err_out, "merge links scan live", sq); goto done; }
  sqlite3_bind_text(imp_st, 1, imp_id, -1, SQLITE_TRANSIENT);
  rc = SQLITE_DONE;
  /* Publishers are single-valued: a live publisher wins; otherwise take only
     the first remapped imported publisher. Genres keep appending all. */
  if (!(publishers && g_hash_table_size(seen) > 0)) {
    while ((rc = sqlite3_step(imp_st)) == SQLITE_ROW) {
      const char *iid = (const char *)sqlite3_column_text(imp_st, 0);
      if (!iid) continue;
      const char *mapped = g_hash_table_lookup(map, iid);
      if (!mapped || g_hash_table_contains(seen, mapped)) continue;
      sqlite3_bind_text(ins_st, 1, live_id, -1, SQLITE_TRANSIENT);
      sqlite3_bind_text(ins_st, 2, mapped, -1, SQLITE_TRANSIENT);
      sqlite3_bind_int64(ins_st, 3, ++max_pos);
      int irc = sqlite3_step(ins_st);
      sqlite3_reset(ins_st);
      sqlite3_clear_bindings(ins_st);
      if (irc != SQLITE_DONE) { set_err(err_out, "merge links insert", sq); goto done; }
      g_hash_table_add(seen, g_strdup(mapped));
      *changed_out = TRUE;
      if (publishers) { rc = SQLITE_DONE; break; }
    }
  }
  if (rc != SQLITE_DONE) { set_err(err_out, "merge links scan imp", sq); goto done; }
  ok = TRUE;
done:
  sqlite3_finalize(live_st);
  sqlite3_finalize(imp_st);
  sqlite3_finalize(ins_st);
  g_hash_table_destroy(seen);
  g_free(live_sql);
  g_free(imp_sql);
  g_free(ins_sql);
  return ok;
}

typedef struct {
  char *id, *title, *type, *url, *cover, *status, *last_release_date, *schedule_type;
  char *created_at, *updated_at;
  int schedule_dow; /* -1 = NULL */
  int schedule_wom; /* -1 = NULL */
  long long episodes_read;
} ImpRow;

static void imp_row_clear(ImpRow *r) {
  g_free(r->id); g_free(r->title); g_free(r->type); g_free(r->url); g_free(r->cover);
  g_free(r->status); g_free(r->last_release_date); g_free(r->schedule_type);
  g_free(r->created_at); g_free(r->updated_at);
}

static gboolean merge_row(sqlite3 *sq, const ImpRow *r, GHashTable *genre_map, GHashTable *pub_map,
                          GHashTable *by_key, GHashTable *live_ids, GHashTable *counted,
                          MergeStats *stats, char **err_out) {
  char *key = series_key(r->type, r->title);
  char *live_id = NULL;
  if (g_hash_table_contains(live_ids, r->id)) live_id = g_strdup(r->id);
  else {
    const char *found = g_hash_table_lookup(by_key, key);
    if (found) live_id = g_strdup(found);
  }

  if (!live_id) {
    /* New series: insert with imported id, remapped links, full log. */
    sqlite3_stmt *ins = NULL;
    gboolean ok = FALSE;
    if (sqlite3_prepare_v2(sq,
        "INSERT INTO main.series (id,title,type,url,cover,episodes_read,status,last_release_date,"
        "schedule_type,schedule_day_of_week,schedule_week_of_month,created_at,updated_at) "
        "VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)", -1, &ins, NULL) != SQLITE_OK) {
      set_err(err_out, "merge series insert prepare", sq);
    } else {
      sqlite3_bind_text(ins, 1, r->id, -1, SQLITE_TRANSIENT);
      sqlite3_bind_text(ins, 2, r->title, -1, SQLITE_TRANSIENT);
      sqlite3_bind_text(ins, 3, r->type, -1, SQLITE_TRANSIENT);
      sqlite3_bind_text(ins, 4, r->url, -1, SQLITE_TRANSIENT);
      sqlite3_bind_text(ins, 5, r->cover, -1, SQLITE_TRANSIENT);
      sqlite3_bind_int64(ins, 6, r->episodes_read);
      sqlite3_bind_text(ins, 7, r->status, -1, SQLITE_TRANSIENT);
      if (r->last_release_date) sqlite3_bind_text(ins, 8, r->last_release_date, -1, SQLITE_TRANSIENT);
      else sqlite3_bind_null(ins, 8);
      sqlite3_bind_text(ins, 9, r->schedule_type, -1, SQLITE_TRANSIENT);
      if (r->schedule_dow >= 0) sqlite3_bind_int(ins, 10, r->schedule_dow); else sqlite3_bind_null(ins, 10);
      if (r->schedule_wom >= 0) sqlite3_bind_int(ins, 11, r->schedule_wom); else sqlite3_bind_null(ins, 11);
      sqlite3_bind_text(ins, 12, r->created_at, -1, SQLITE_TRANSIENT);
      sqlite3_bind_text(ins, 13, r->updated_at, -1, SQLITE_TRANSIENT);
      int rc = sqlite3_step(ins);
      if (rc != SQLITE_DONE) set_err(err_out, "merge series insert", sq);
      else ok = TRUE;
      sqlite3_finalize(ins);
    }
    if (!ok) { g_free(live_id); g_free(key); return FALSE; }
    g_hash_table_add(live_ids, g_strdup(r->id));
    if (!g_hash_table_contains(by_key, key))
      g_hash_table_insert(by_key, g_strdup(key), g_strdup(r->id));
    gboolean changed = FALSE;
    if (!merge_reading_log(sq, r->id, r->id, &stats->reading_dates_added, &changed, err_out)) {
      g_free(live_id); g_free(key); return FALSE;
    }
    if (!merge_links(sq, FALSE, r->id, r->id, genre_map, &changed, err_out) ||
        !merge_links(sq, TRUE, r->id, r->id, pub_map, &changed, err_out)) {
      g_free(live_id); g_free(key); return FALSE;
    }
    stats->series_added++;
    g_free(live_id);
    g_free(key);
    return TRUE;
  }

  /* Matched: existing metadata wins (fill empty), progress max, log union, links append. */
  sqlite3_stmt *sel = NULL;
  char *l_url = NULL, *l_cover = NULL, *l_last = NULL, *l_created = NULL, *l_updated = NULL;
  gboolean ok = FALSE;
  if (sqlite3_prepare_v2(sq,
      "SELECT url, cover, episodes_read, last_release_date, created_at, updated_at "
      "FROM main.series WHERE id = ?1", -1, &sel, NULL) != SQLITE_OK) {
    set_err(err_out, "merge series select prepare", sq);
    goto matched_done;
  }
  sqlite3_bind_text(sel, 1, live_id, -1, SQLITE_TRANSIENT);
  if (sqlite3_step(sel) != SQLITE_ROW) {
    set_err(err_out, "merge series select", sq);
    goto matched_done;
  }
  {
    l_url = ctext0(sel, 0);
    l_cover = ctext0(sel, 1);
    long long l_eps = sqlite3_column_int64(sel, 2);
    l_last = ctext_nullable(sel, 3);
    l_created = ctext0(sel, 4);
    l_updated = ctext0(sel, 5);
    sqlite3_finalize(sel);
    sel = NULL;

    long long eps = l_eps > r->episodes_read ? l_eps : r->episodes_read;
    const char *url = *l_url ? l_url : r->url;
    const char *cover = *l_cover ? l_cover : r->cover;
    const char *last = (l_last && *l_last) ? l_last : r->last_release_date;
    const char *created = strcmp(l_created, r->created_at) <= 0 ? l_created : r->created_at;
    const char *updated = strcmp(l_updated, r->updated_at) >= 0 ? l_updated : r->updated_at;
    gboolean last_changed = ((l_last == NULL) != (last == NULL)) ||
                            (last && l_last && strcmp(last, l_last) != 0);
    gboolean changed = eps != l_eps || strcmp(url, l_url) != 0 || strcmp(cover, l_cover) != 0 ||
                       last_changed || strcmp(created, l_created) != 0 ||
                       strcmp(updated, l_updated) != 0;
    if (changed) {
      sqlite3_stmt *upd = NULL;
      if (sqlite3_prepare_v2(sq,
          "UPDATE main.series SET url=?1, cover=?2, episodes_read=?3, last_release_date=?4, "
          "created_at=?5, updated_at=?6 WHERE id=?7", -1, &upd, NULL) != SQLITE_OK) {
        set_err(err_out, "merge series update prepare", sq);
        goto matched_done;
      }
      sqlite3_bind_text(upd, 1, url, -1, SQLITE_TRANSIENT);
      sqlite3_bind_text(upd, 2, cover, -1, SQLITE_TRANSIENT);
      sqlite3_bind_int64(upd, 3, eps);
      if (last) sqlite3_bind_text(upd, 4, last, -1, SQLITE_TRANSIENT);
      else sqlite3_bind_null(upd, 4);
      sqlite3_bind_text(upd, 5, created, -1, SQLITE_TRANSIENT);
      sqlite3_bind_text(upd, 6, updated, -1, SQLITE_TRANSIENT);
      sqlite3_bind_text(upd, 7, live_id, -1, SQLITE_TRANSIENT);
      int urc = sqlite3_step(upd);
      sqlite3_finalize(upd);
      if (urc != SQLITE_DONE) {
        set_err(err_out, "merge series update", sq);
        goto matched_done;
      }
    }
    if (!merge_reading_log(sq, live_id, r->id, &stats->reading_dates_added, &changed, err_out)) {
      goto matched_done;
    }
    if (!merge_links(sq, FALSE, live_id, r->id, genre_map, &changed, err_out) ||
        !merge_links(sq, TRUE, live_id, r->id, pub_map, &changed, err_out)) {
      goto matched_done;
    }
    if (g_hash_table_add(counted, g_strdup(live_id))) {
      if (changed) stats->series_updated++;
      else stats->series_unchanged++;
    }
    ok = TRUE;
  }
matched_done:
  sqlite3_finalize(sel);
  g_free(live_id);
  g_free(key);
  g_free(l_url);
  g_free(l_cover);
  g_free(l_last);
  g_free(l_created);
  g_free(l_updated);
  return ok;
}

static gboolean merge_series(sqlite3 *sq, GHashTable *genre_map, GHashTable *pub_map,
                             MergeStats *stats, char **err_out) {
  GHashTable *by_key = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, g_free);
  GHashTable *live_ids = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, NULL);
  GHashTable *counted = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, NULL);
  sqlite3_stmt *live_sel = NULL, *imp_sel = NULL;
  gboolean ok = FALSE;

  if (sqlite3_prepare_v2(sq, "SELECT id, type, title FROM main.series", -1, &live_sel, NULL) != SQLITE_OK ||
      sqlite3_prepare_v2(sq,
        "SELECT id,title,type,url,cover,episodes_read,status,last_release_date,schedule_type,"
        "schedule_day_of_week,schedule_week_of_month,created_at,updated_at FROM imp.series", -1, &imp_sel, NULL) != SQLITE_OK) {
    set_err(err_out, "merge series prepare", sq);
    goto done;
  }
  int rc;
  while ((rc = sqlite3_step(live_sel)) == SQLITE_ROW) {
    const char *id = ctext(live_sel, 0);
    const char *type = ctext(live_sel, 1);
    const char *title = ctext(live_sel, 2);
    if (!*id) continue;
    g_hash_table_add(live_ids, g_strdup(id));
    char *key = series_key(type, title);
    if (!g_hash_table_contains(by_key, key))
      g_hash_table_insert(by_key, key, g_strdup(id));
    else
      g_free(key);
  }
  if (rc != SQLITE_DONE) { set_err(err_out, "merge series scan live", sq); goto done; }

  while ((rc = sqlite3_step(imp_sel)) == SQLITE_ROW) {
    ImpRow row = {0};
    row.id = ctext0(imp_sel, 0);
    row.title = ctext0(imp_sel, 1);
    row.type = ctext0(imp_sel, 2);
    row.url = ctext0(imp_sel, 3);
    row.cover = ctext0(imp_sel, 4);
    row.episodes_read = sqlite3_column_int64(imp_sel, 5);
    row.status = ctext0(imp_sel, 6);
    row.last_release_date = ctext_nullable(imp_sel, 7);
    row.schedule_type = ctext0(imp_sel, 8);
    row.schedule_dow = sqlite3_column_type(imp_sel, 9) == SQLITE_NULL ? -1 : sqlite3_column_int(imp_sel, 9);
    row.schedule_wom = sqlite3_column_type(imp_sel, 10) == SQLITE_NULL ? -1 : sqlite3_column_int(imp_sel, 10);
    row.created_at = ctext0(imp_sel, 11);
    row.updated_at = ctext0(imp_sel, 12);
    if (!*row.id) { imp_row_clear(&row); continue; }
    gboolean rok = merge_row(sq, &row, genre_map, pub_map, by_key, live_ids, counted, stats, err_out);
    imp_row_clear(&row);
    if (!rok) goto done;
  }
  if (rc != SQLITE_DONE) { set_err(err_out, "merge series scan imp", sq); goto done; }
  ok = TRUE;
done:
  sqlite3_finalize(live_sel);
  sqlite3_finalize(imp_sel);
  g_hash_table_destroy(by_key);
  g_hash_table_destroy(live_ids);
  g_hash_table_destroy(counted);
  return ok;
}

gboolean dataio_merge_from(Db *db, const char *path, MergeStats *stats_out, char **err_out) {
  if (stats_out) memset(stats_out, 0, sizeof *stats_out);
  const char *live = db_file_path(db);
  char *tmp = g_strdup_printf("%s.import-tmp-%d", live, (int)getpid());
  char *work = NULL;
  sqlite3 *sq = NULL;
  GHashTable *genre_map = NULL, *pub_map = NULL;
  AssetMap *assets = NULL;
  MergeStats stats = {0};
  gboolean ok = FALSE;

  if (!copy_db_file(path, tmp, err_out)) { g_free(tmp); return FALSE; }
  if (!validate_db_file(tmp, err_out)) {
    unlink(tmp); g_free(tmp); return FALSE;
  }
  assets = take_embedded_assets(tmp);
  collect_sibling_assets(path, tmp, assets);
  /* checkpoint live so the main file copy is complete and current */
  sqlite3_exec(db_handle(db), "PRAGMA wal_checkpoint(TRUNCATE)", NULL, NULL, NULL);
  work = g_strdup_printf("%s.merge-work-%d", live, (int)getpid());
  if (!copy_plain(live, work, err_out)) goto done;

  if (sqlite3_open_v2(work, &sq, SQLITE_OPEN_READWRITE, NULL) != SQLITE_OK) {
    if (err_out) *err_out = g_strdup_printf("merge open: %s", sq ? sqlite3_errmsg(sq) : "cannot open");
    goto done;
  }
  sqlite3_busy_timeout(sq, 5000);
  sqlite3_exec(sq, "PRAGMA foreign_keys = ON", NULL, NULL, NULL);
  {
    sqlite3_stmt *att = NULL;
    if (sqlite3_prepare_v2(sq, "ATTACH DATABASE ?1 AS imp", -1, &att, NULL) != SQLITE_OK) {
      set_err(err_out, "merge attach prepare", sq);
      goto done;
    }
    sqlite3_bind_text(att, 1, tmp, -1, SQLITE_TRANSIENT);
    int arc = sqlite3_step(att);
    sqlite3_finalize(att);
    if (arc != SQLITE_DONE) { set_err(err_out, "merge attach", sq); goto done; }
  }
  if (sqlite3_exec(sq, "BEGIN IMMEDIATE", NULL, NULL, NULL) != SQLITE_OK) {
    set_err(err_out, "merge begin", sq);
    goto done;
  }

  genre_map = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, g_free);
  pub_map = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, g_free);
  if (!merge_taxonomy(sq, FALSE, genre_map, &stats.genres_added, err_out) ||
      !merge_taxonomy(sq, TRUE, pub_map, &stats.publishers_added, err_out) ||
      !merge_series(sq, genre_map, pub_map, &stats, err_out)) {
    sqlite3_exec(sq, "ROLLBACK", NULL, NULL, NULL);
    goto done;
  }
  {
    sqlite3_stmt *fk = NULL;
    if (sqlite3_prepare_v2(sq, "PRAGMA foreign_key_check", -1, &fk, NULL) != SQLITE_OK) {
      set_err(err_out, "merge foreign_key_check prepare", sq);
      sqlite3_exec(sq, "ROLLBACK", NULL, NULL, NULL);
      goto done;
    }
    int frc = sqlite3_step(fk);
    sqlite3_finalize(fk);
    if (frc == SQLITE_ROW) {
      if (err_out) *err_out = g_strdup("foreign_key_check failed");
      sqlite3_exec(sq, "ROLLBACK", NULL, NULL, NULL);
      goto done;
    }
  }
  if (sqlite3_exec(sq, "COMMIT", NULL, NULL, NULL) != SQLITE_OK) {
    set_err(err_out, "merge commit", sq);
    sqlite3_exec(sq, "ROLLBACK", NULL, NULL, NULL);
    goto done;
  }
  /* fold work WAL into the main file before swapping */
  sqlite3_exec(sq, "PRAGMA wal_checkpoint(TRUNCATE)", NULL, NULL, NULL);
  sqlite3_close(sq);
  sq = NULL;
  {
    char *wwal = g_strconcat(work, "-wal", NULL);
    char *wshm = g_strconcat(work, "-shm", NULL);
    unlink(wwal); unlink(wshm);
    g_free(wwal); g_free(wshm);
  }
  ok = write_assets(db, assets, FALSE, err_out);
  if (ok) ok = swap_in_file(db, work, err_out);
  if (ok && stats_out) *stats_out = stats;
done:
  if (sq) sqlite3_close(sq);
  if (work) { unlink(work); g_free(work); }
  if (genre_map) g_hash_table_destroy(genre_map);
  if (pub_map) g_hash_table_destroy(pub_map);
  if (assets) g_hash_table_destroy(assets);
  unlink(tmp);
  g_free(tmp);
  return ok;
}
