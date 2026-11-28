import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Gdk from "gi://Gdk";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import GdkPixbuf from "gi://GdkPixbuf";

import * as Constants from "./constants.js";
import { gettext as _, } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

// Building blocks shared by the preferences pages (stations, radio search, YouTube search), so they look alike.
// Only GTK / libadwaita features and named colors that GNOME 46 (GTK 4.14, libadwaita 1.5) knows.

const CSS = `
.pb-image-tile { border-radius: 8px; }
.pb-image-tile.pb-placeholder { background-color: alpha(currentColor, 0.1); }

/* A list that scrolls inside its own card; the card itself stays put. */
.pb-list-card { min-height: 200px; }
list.boxed-list.pb-in-card { background: none; box-shadow: none; border-radius: 0; }
/* Separators as top lines from the second row on: GTK keeps the list's placeholder as last child, so the
   last row is no :last-child and would keep libadwaita's bottom line. */
list.boxed-list.pb-in-card > row { border-bottom-width: 0; border-top: 1px solid @card_shade_color; }
list.boxed-list.pb-in-card > row:first-child { border-top-width: 0; }
.pb-list-placeholder { padding: 24px; }

.pb-drag-handle { padding: 8px 4px; opacity: 0.55; }
.pb-drag-handle:hover { opacity: 1; }

/* Drop place while dragging a station: a slit in window color, as if the card were cut open there. */
list.boxed-list > row.pb-drop-gap {
    min-height: 12px;
    padding: 0;
    background-color: @window_bg_color;
    border-bottom-width: 0;
    border-top-width: 0;
    box-shadow: inset 0 1px @card_shade_color, inset 0 -1px @card_shade_color;
}

/* The station row that follows the pointer: opaque (the card color is translucent in the dark style),
   lifted, and a bit narrower than the list, so the drop place stays visible at its sides. */
list.boxed-list.pb-drag-ghost {
    background-color: @window_bg_color;
    background-image: image(@card_bg_color);
    box-shadow: 0 4px 14px 2px alpha(black, 0.3);
    margin-left: 14px;
    margin-right: 14px;
}
`;

let cssProvider = null;

// Call once per preferences window; uninstallStyles() when it closes.
export function installStyles() {
    if (cssProvider) return;
    cssProvider = new Gtk.CssProvider();
    cssProvider.load_from_string(CSS);
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), cssProvider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
}
export function uninstallStyles() {
    if (!cssProvider) return;
    Gtk.StyleContext.remove_provider_for_display(Gdk.Display.get_default(), cssProvider);
    cssProvider = null;
}

// A rounded image tile of a fixed size. Images of about the tile's shape fill it (cut to fit), others are
// fit in. Without an image a neutral tile with a note icon is shown.
export function createImageTile(width, height) {
    const box = new Gtk.Box({
        css_classes: ["pb-image-tile"],
        valign: Gtk.Align.CENTER,
        halign: Gtk.Align.CENTER,
        overflow: Gtk.Overflow.HIDDEN,
        width_request: width,
        height_request: height,
        // Fixed size: the centered placeholder icon must not make the tile grow.
        hexpand: false,
        vexpand: false,
    });
    let pixbuf = null;
    const area = new Gtk.DrawingArea({ content_width: width, content_height: height });
    area.set_draw_func((_area, cr, w, h) => {
        if (pixbuf) {
            const pw = pixbuf.get_width(), ph = pixbuf.get_height();
            const tileRatio = w / h, imageRatio = pw / ph;
            const cover = imageRatio / tileRatio >= Constants.IMAGE_COVER_RATIO_MIN && imageRatio / tileRatio <= Constants.IMAGE_COVER_RATIO_MAX;
            const scale = cover ? Math.max(w / pw, h / ph) : Math.min(w / pw, h / ph);
            cr.translate((w - pw * scale) / 2, (h - ph * scale) / 2);
            cr.scale(scale, scale);
            Gdk.cairo_set_source_pixbuf(cr, pixbuf, 0, 0);
            cr.paint();
        }
        cr.$dispose();
    });
    const icon = new Gtk.Image({
        icon_name: Constants.ICON_CHANNEL_THUMB_PLACEHOLDER,
        pixel_size: Math.min(16, Math.round(Math.min(width, height) / 2)),
        hexpand: true,
        halign: Gtk.Align.CENTER,
    });

    const show = (newPixbuf) => {
        // Keep at most twice the tile size in memory (sharp on HiDPI screens).
        // The smaller scale still covers the tile at double size, so cutting to fit stays sharp too.
        if (newPixbuf) {
            const scale = Math.max((2 * width) / newPixbuf.get_width(), (2 * height) / newPixbuf.get_height());
            if (scale < 1)
                newPixbuf = newPixbuf.scale_simple(Math.max(1, Math.round(newPixbuf.get_width() * scale)),
                    Math.max(1, Math.round(newPixbuf.get_height() * scale)), GdkPixbuf.InterpType.BILINEAR);
        }
        pixbuf = newPixbuf;
        const child = pixbuf ? area : icon;
        if (box.get_first_child() !== child) {
            if (box.get_first_child()) box.remove(box.get_first_child());
            box.append(child);
        }
        if (pixbuf) {
            box.remove_css_class("pb-placeholder");
            area.queue_draw();
        } else {
            box.add_css_class("pb-placeholder");
        }
    };
    show(null);

    return {
        widget: box,
        // A local image file, e.g. a saved station logo.
        showFile(path) {
            let loaded = null;
            if (path && GLib.file_test(path, GLib.FileTest.EXISTS)) {
                try { loaded = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 2 * width, 2 * height, true); }
                catch (e) { console.warn(`${Constants.LOG_PREFIX_PREPS} ${Constants.LOG_ERROR_LOAD_THUMBNAIL}:[${e}]`); }
            }
            show(loaded);
        },
        // A remote image (http/https URI), loaded without blocking the window. The placeholder stays on failure.
        showUri(uri) {
            if (!uri) return;
            Gio.File.new_for_uri(uri).load_bytes_async(null, (file, result) => {
                try {
                    const [bytes] = file.load_bytes_finish(result);
                    show(GdkPixbuf.Pixbuf.new_from_stream(Gio.MemoryInputStream.new_from_bytes(bytes), null));
                } catch (e) {
                    console.debug(`${Constants.LOG_PREFIX_PREPS} ${Constants.LOG_ERROR_LOAD_THUMBNAIL}: [${uri}] [${e}]`);
                }
            });
        },
    };
}

// A boxed list in its own card that fills the page and scrolls on its own. setPlaceholder() sets the text the
// card shows while the list is empty. wrap: optional function that puts the list into another widget (e.g. an
// overlay) and returns that, before it goes into the card.
export function createListCard(wrap = null) {
    const listBox = new Gtk.ListBox({ selection_mode: Gtk.SelectionMode.NONE, css_classes: ["boxed-list", "pb-in-card"] });
    const placeholder = new Gtk.Label({ css_classes: ["dim-label", "pb-list-placeholder"], wrap: true, justify: Gtk.Justification.CENTER });
    listBox.set_placeholder(placeholder);
    const scrolled = new Gtk.ScrolledWindow({
        child: wrap ? wrap(listBox) : listBox,
        hscrollbar_policy: Gtk.PolicyType.NEVER,
        vexpand: true,
        css_classes: ["card", "pb-list-card"],
        overflow: Gtk.Overflow.HIDDEN,
    });
    return {
        widget: scrolled,
        listBox,
        setPlaceholder: (text) => { placeholder.label = text; },
        // Removes all rows and scrolls back to the top.
        clear() {
            let row;
            while ((row = listBox.get_row_at_index(0)) !== null) listBox.remove(row);
            scrolled.get_vadjustment().set_value(0);
        },
    };
}

// Layout of the search pages: the search field stays at the top, the results scroll in their own card below.
// setBusy() shows a spinner next to the results title.
export function createSearchLayout(page, entryPlaceholder) {
    const searchGroup = new Adw.PreferencesGroup();
    const entry = new Gtk.SearchEntry({ hexpand: true, placeholder_text: entryPlaceholder });
    const button = new Gtk.Button({ label: _("Search"), css_classes: ["suggested-action"] });
    const box = new Gtk.Box({ spacing: 10 });
    box.append(entry);
    box.append(button);
    searchGroup.add(box);

    const resultsGroup = new Adw.PreferencesGroup({ title: _("Search Results"), vexpand: true });
    const spinner = new Gtk.Spinner({ valign: Gtk.Align.CENTER, visible: false });
    resultsGroup.set_header_suffix(spinner);
    const card = createListCard();
    resultsGroup.add(card.widget);

    page.add(searchGroup);
    page.add(resultsGroup);
    return {
        groups: [searchGroup, resultsGroup],
        entry,
        button,
        card,
        setBusy(busy) {
            spinner.visible = busy;
            spinner.spinning = busy;
        },
    };
}

// Row of a search result: [image tile] title / two lines of details ... [add button]. Plain text, no markup
// (names may contain "<" or "&"). The tooltip shows the link; clicking the row copies it.
export function createResultRow(title, subtitle, link, tile, addButton) {
    const row = new Adw.ActionRow({
        title: title ?? "",
        subtitle: subtitle ?? "",
        subtitle_lines: 2,
        title_lines: 2,
        use_markup: false,
        activatable: Boolean(link),
        tooltip_text: link ? `${link}\n${_("Click to copy the link")}` : null,
    });
    row.add_prefix(tile.widget);
    row.add_suffix(addButton.widget);
    if (link) {
        row.connect("activated", () => {
            // An explicit string value: a plain JS string does not arrive as text in the clipboard.
            const value = new GObject.Value();
            value.init(GObject.TYPE_STRING);
            value.set_string(link);
            row.get_clipboard().set_content(Gdk.ContentProvider.new_for_value(value));
            // Short confirmation at the bottom of the preferences window.
            row.get_root().add_toast(new Adw.Toast({ title: _("Link copied"), timeout: 2 }));
        });
    }
    return row;
}
