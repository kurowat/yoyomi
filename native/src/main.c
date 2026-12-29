#include "db.h"
#include "window.h"
#include "assets.h"
#include "dataio.h"
#include <gtk/gtk.h>
#include <string.h>
#include <stdlib.h>

static Db *g_db;

static void on_activate(GtkApplication *app, gpointer user_data) {
  (void)user_data;
  assets_init_resources();
  g_db = db_open_app_home();
  GtkWidget *win = window_create(app, g_db);
  gtk_window_present(GTK_WINDOW(win));
}

int main(int argc, char **argv) {
  /* Headless modes: --export <path> | --import <path> */
  if (argc >= 3 && (!strcmp(argv[1], "--export") || !strcmp(argv[1], "--import"))) {
    assets_init_resources();
    Db *db = db_open_app_home();
    char *err = NULL;
    gboolean ok;
    if (!strcmp(argv[1], "--export")) {
      ok = dataio_export_to(db, argv[2], &err);
    } else {
      long long n = 0;
      ok = dataio_import_from(db, argv[2], &err, &n);
      if (ok) g_print("imported %lld series\n", n);
    }
    db_close(db);
    if (!ok) { g_printerr("%s failed: %s\n", argv[1], err ? err : "?"); return 1; }
    return 0;
  }

  GtkApplication *app = gtk_application_new("com.github.watson.reading-manager",
                                             G_APPLICATION_DEFAULT_FLAGS);
  g_signal_connect(app, "activate", G_CALLBACK(on_activate), NULL);
  int status = g_application_run(G_APPLICATION(app), argc, argv);
  g_object_unref(app);
  if (g_db) db_close(g_db);
  return status;
}
