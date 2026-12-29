#pragma once
#include "db.h"
#include <gtk/gtk.h>

GtkWidget *window_create(GtkApplication *app, Db *db);
