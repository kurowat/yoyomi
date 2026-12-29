#include "window.h"
#include "assets.h"
#include "bridge.h"
#include <webkit2/webkit2.h>

static void on_probe_done(GObject *src, GAsyncResult *res, gpointer ud) {
  (void)ud;
  GError *err = NULL;
  JSCValue *v = webkit_web_view_evaluate_javascript_finish(WEBKIT_WEB_VIEW(src), res, &err);
  if (v) { char *txt = jsc_value_to_string(v); g_printerr("probe: %s\n", txt); g_free(txt); }
  else g_printerr("probe failed: %s\n", err ? err->message : "?");
  g_clear_error(&err);
}

static void on_load_changed(WebKitWebView *v, WebKitLoadEvent ev, gpointer ud) {
  (void)ud;
  if (ev == WEBKIT_LOAD_FINISHED) {
    g_printerr("webview: loaded %s\n", webkit_web_view_get_uri(v));
    if (g_getenv("RM_OPEN")) {
      const char *kind = g_getenv("RM_OPEN");
      char *js = g_strdup_printf("setTimeout(()=>Taxonomy.open('%s'), 1200);", kind);
      webkit_web_view_evaluate_javascript(v, js, -1, NULL, NULL, NULL, NULL, NULL);
      g_free(js);
    }
    if (g_getenv("RM_SOAK"))
      webkit_web_view_evaluate_javascript(v,
        "let i=0; window.__soak=setInterval(()=>{ i++; location.hash=['#dashboard','#calendar','#schedule'][i%3];"
        " if(i%5===0) document.querySelector('.status-chip')?.click();"
        " if(i%10===0){ Series.openAddModal(); setTimeout(()=>document.getElementById('modal-series')?.classList.remove('open'),60); } },200);",
        -1, NULL, NULL, NULL, NULL, NULL);
    if (g_getenv("RM_DEBUG"))
      webkit_web_view_evaluate_javascript(v,
        "document.title + '|' + innerWidth + 'x' + innerHeight + '|dpr=' + devicePixelRatio + '|' + (document.querySelector('header')?.getBoundingClientRect().width||0) + ' headerW|' + (document.querySelector('.series-card')?.getBoundingClientRect().width||0) + ' cardW|bodyH=' + document.body.scrollHeight + '|logo=' + JSON.stringify(document.querySelector('.series-tag-logo')?.getBoundingClientRect()) + '|btn=' + JSON.stringify(document.querySelector('.series-tag-icon')?.getBoundingClientRect()) + '|cover=' + JSON.stringify(document.querySelector('.series-card-media')?.getBoundingClientRect()) + '|vcenter=' + (()=>{const c=document.querySelector('.series-card-media')?.getBoundingClientRect(); const l=document.querySelector('.series-tag-icon')?.getBoundingClientRect(); const card=document.querySelector('.series-card')?.getBoundingClientRect(); return l&&c&&card ? ('logoC=' + (l.top+l.height/2).toFixed(1) + ' spaceC=' + ((c.bottom+card.bottom)/2).toFixed(1)) : 'n/a';})()",
        -1, NULL, NULL, NULL, (GAsyncReadyCallback)on_probe_done, NULL);
  }
}

GtkWidget *window_create(GtkApplication *app, Db *db) {
  GtkWidget *win = gtk_application_window_new(app);
  gtk_window_set_title(GTK_WINDOW(win), "読書管理");
  gtk_window_set_default_size(GTK_WINDOW(win), 1240, 820);

  /* window icon: original star mark, same file the web favicon uses (from GResource) */
  GError *icon_err = NULL;
  GdkPixbuf *icon = gdk_pixbuf_new_from_resource("/app/icon.png", &icon_err);
  if (icon) {
    gtk_window_set_icon(GTK_WINDOW(win), icon);
    g_object_unref(icon);
  } else {
    g_printerr("window icon: %s\n", icon_err ? icon_err->message : "?");
    g_clear_error(&icon_err);
  }

  WebKitWebView *view = WEBKIT_WEB_VIEW(webkit_web_view_new());
  webkit_web_view_set_background_color(view, &(GdkRGBA){0.851, 0.875, 0.925, 1.0} /* #D9DFEC page color */);
  assets_register_scheme(view, db_assets_dir(db));
  bridge_register(view, db);

  GtkWidget *scrolled = gtk_scrolled_window_new(NULL, NULL);
  gtk_container_add(GTK_CONTAINER(scrolled), GTK_WIDGET(view));
  gtk_container_add(GTK_CONTAINER(win), scrolled);
  gtk_widget_show_all(win);

  g_signal_connect(view, "load-changed", G_CALLBACK(on_load_changed), NULL);
  webkit_web_view_load_uri(view, "app://localhost/index.html");
  return win;
}
