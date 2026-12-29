#pragma once
#include "db.h"
#include <glib.h>

/* Export current DB to path via sqlite backup API (WAL-consistent). */
gboolean dataio_export_to(Db *db, const char *path, char **err_out);
/* Import path: validate on a temp copy, back up current, swap, reopen. */
gboolean dataio_import_from(Db *db, const char *path, char **err_out, long long *series_count_out);
