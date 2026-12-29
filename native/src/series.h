#pragma once
#include "db.h"
#include <json-glib/json-glib.h>

/* Each returns a new JsonNode (object), or NULL with *err set. */
JsonNode *series_list_json(Db *db);
JsonNode *series_get_json(Db *db, const char *id);
JsonNode *series_create_json(Db *db, JsonObject *params, char **err_out);
JsonNode *series_update_json(Db *db, const char *id, JsonObject *params, char **err_out);
JsonNode *series_delete_json(Db *db, const char *id, char **err_out);
