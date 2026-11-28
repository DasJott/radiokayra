import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";
import Pango from "gi://Pango";

import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { gettext as _, } from "resource:///org/gnome/shell/extensions/extension.js";

// Inline list below the controls: the recent songs, click one to download it, or all of them.
export const DownloadListPopup = GObject.registerClass(
    {
        GTypeName: "PanelBlasterDownloadListPopup",
    },
    class extends PopupMenu.PopupBaseMenuItem {
        constructor(shellVersion) {
            super({
                hover: false,
                activate: false,
                can_focus: false,
            });
            this.track_hover = false;
            this._shellVersion = shellVersion;
            this._box = new St.BoxLayout({ style_class: "layout-box", x_expand: true });
            if (shellVersion < 48) this._box.vertical = true;
            else this._box.orientation = Clutter.Orientation.VERTICAL;
            this.add_child(this._box);
            this.hide();
        }

        // entries: [{label, ...}]; onDownload(entries) gets the entries to download.
        // emptyText: what to say when there is nothing to download.
        setEntries(entries, onDownload, emptyText) {
            this._box.destroy_all_children();
            if (entries.length === 0) {
                this._box.add_child(new St.Label({
                    text: emptyText,
                    x_align: Clutter.ActorAlign.CENTER,
                    x_expand: true,
                    style: "padding:5px",
                }));
                return;
            }
            for (const entry of entries)
                this._box.add_child(this._createButton(entry.label, () => onDownload([entry])));
            if (entries.length > 1)
                this._box.add_child(this._createButton(_("Download all"), () => onDownload(entries)));
        }

        _createButton(text, onClicked) {
            const label = new St.Label({ text, x_align: Clutter.ActorAlign.CENTER });
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            const button = new St.Button({
                style_class: "button",
                x_expand: true,
                can_focus: true,
                child: label,
                style: "margin:2px 0",
            });
            button.connect("clicked", () => onClicked());
            return button;
        }

        clear() {
            this._box?.destroy();
            this._box = null;
        }
    },
);
