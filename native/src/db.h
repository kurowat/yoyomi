#pragma once
#include <glib.h>
#include <sqlite3.h>

typedef struct Db Db;

Db *db_open_app_home(void);                 /* XDG data dir, first-run import */
Db *db_open_path(const char *path);         /* explicit path (CLI import/export) */
void db_close(Db *db);
sqlite3 *db_handle(Db *db);
const char *db_file_path(Db *db);
const char *db_assets_dir(Db *db); /* <data dir>/assets/publishers (created) */
void db_reopen(Db *db);                     /* close + reopen same path (after import swap) */
void db_detach_handle(Db *db);              /* close handle, keep path (file swap) */
char *db_new_uid(void);
