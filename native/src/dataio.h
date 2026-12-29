#pragma once
#include "db.h"
#include <glib.h>

typedef struct {
  long long series_added;
  long long series_updated;
  long long series_unchanged;
  long long genres_added;
  long long publishers_added;
  long long reading_dates_added;
} MergeStats;

/* Export current DB to path via sqlite backup API (WAL-consistent). */
gboolean dataio_export_to(Db *db, const char *path, char **err_out);
/* Import path: validate on a temp copy, back up current, swap, reopen. */
gboolean dataio_import_from(Db *db, const char *path, char **err_out, long long *series_count_out);
/* Merge path: apply validated import into a temp copy of the live DB in one
   transaction, then back up and swap (same safety path as replace import). */
gboolean dataio_merge_from(Db *db, const char *path, MergeStats *stats_out, char **err_out);
