#pragma once
#include "db.h"
#include <webkit2/webkit2.h>
#include <gtk/gtk.h>

void bridge_register(WebKitWebView *view, Db *db);
void bridge_set_db(Db *db); /* for tests: set db without a webview */
/* Pure envelope core: parse {id,method,params}, dispatch, return payload JSON
   (caller frees). *ok_out set to 1/0. Extracted from the signal handler. */
char *bridge_handle_message(const char *msg, int *ok_out);
