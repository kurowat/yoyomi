#pragma once
#include <webkit2/webkit2.h>

void assets_init_resources(void); /* must be called before serving */
void assets_register_scheme(WebKitWebView *view, const char *publishers_dir);
