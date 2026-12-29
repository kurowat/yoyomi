#pragma once
#include "db.h"
#include <json-glib/json-glib.h>

/* kind is "genres" or "publishers". Each returns a new JsonNode or NULL with *err set.
   icon is publishers-only (NULL = leave unchanged on update, '' on create). */
JsonNode *lookup_list_json(Db *db, const char *kind);
JsonNode *lookup_create_json(Db *db, const char *kind, const char *name, const char *icon, char **err_out);
JsonNode *lookup_update_json(Db *db, const char *kind, const char *id, const char *name, const char *icon, char **err_out);
JsonNode *lookup_delete_json(Db *db, const char *kind, const char *id, char **err_out);
