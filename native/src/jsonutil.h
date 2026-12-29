#pragma once
#include <json-glib/json-glib.h>
#include <glib.h>

/* Typed getters over JsonObject (return defaults on missing/wrong type). */
const char *ju_get_string(JsonObject *obj, const char *key, const char *dflt);
long long ju_get_int(JsonObject *obj, const char *key, long long dflt);
int ju_get_int_opt(JsonObject *obj, const char *key, int *out); /* 1 if present int */
/* String array from a JSON array; caller frees with g_strfreev. Empty array if absent. */
char **ju_get_string_array(JsonObject *obj, const char *key);
/* Dedupe keeping first occurrence (frees input, returns new array). */
char **ju_dedupe(char **arr);

JsonNode *ju_error_node(const char *msg);
JsonNode *ju_ok_node(void);
