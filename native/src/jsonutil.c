#include "jsonutil.h"
#include <string.h>

const char *ju_get_string(JsonObject *obj, const char *key, const char *dflt) {
  if (!obj || !json_object_has_member(obj, key)) return dflt;
  JsonNode *n = json_object_get_member(obj, key);
  if (!n || JSON_NODE_TYPE(n) != JSON_NODE_VALUE || !json_node_get_string(n)) return dflt;
  const char *v = json_node_get_string(n);
  return v ? v : dflt;
}

long long ju_get_int(JsonObject *obj, const char *key, long long dflt) {
  int out;
  return ju_get_int_opt(obj, key, &out) ? out : dflt;
}

int ju_get_int_opt(JsonObject *obj, const char *key, int *out) {
  if (!obj || !json_object_has_member(obj, key)) return 0;
  JsonNode *n = json_object_get_member(obj, key);
  if (!n || JSON_NODE_TYPE(n) != JSON_NODE_VALUE) return 0;
  *out = (int)json_node_get_int(n);
  return 1;
}

char **ju_get_string_array(JsonObject *obj, const char *key) {
  char **arr = g_new0(char *, 1);
  if (!obj || !json_object_has_member(obj, key)) return arr;
  JsonNode *n = json_object_get_member(obj, key);
  if (!n || JSON_NODE_TYPE(n) != JSON_NODE_ARRAY) return arr;
  JsonArray *a = json_node_get_array(n);
  guint len = json_array_get_length(a);
  arr = g_renew(char *, arr, len + 1);
  for (guint i = 0; i < len; i++) {
    JsonNode *el = json_array_get_element(a, i);
    arr[i] = g_strdup(JSON_NODE_TYPE(el) == JSON_NODE_VALUE && json_node_get_string(el)
                        ? json_node_get_string(el) : "");
  }
  arr[len] = NULL;
  return arr;
}

char **ju_dedupe(char **arr) {
  guint n = g_strv_length(arr), m = 0;
  for (guint i = 0; i < n; i++) {
    gboolean dup = FALSE;
    for (guint j = 0; j < m; j++) if (strcmp(arr[j], arr[i]) == 0) { dup = TRUE; break; }
    if (dup) g_free(arr[i]); else arr[m++] = arr[i];
  }
  arr = g_renew(char *, arr, m + 1);
  arr[m] = NULL;
  return arr;
}

JsonNode *ju_error_node(const char *msg) {
  JsonObject *o = json_object_new();
  json_object_set_string_member(o, "error", msg);
  JsonNode *n = json_node_new(JSON_NODE_OBJECT);
  json_node_take_object(n, o);
  return n;
}

JsonNode *ju_ok_node(void) {
  JsonObject *o = json_object_new();
  json_object_set_boolean_member(o, "ok", TRUE);
  JsonNode *n = json_node_new(JSON_NODE_OBJECT);
  json_node_take_object(n, o);
  return n;
}
