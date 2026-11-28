import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";
import Pango from "gi://Pango";

import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { HoverTooltip } from "./tooltip.js";
import * as Constants from "./constants.js";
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
            this._tooltip = new HoverTooltip();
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
            // The songs scroll once there are more than DOWNLOAD_LIST_MAX_ROWS; "Download all" stays below them.
            const songs = new St.BoxLayout({ x_expand: true });
            if (this._shellVersion < 48) songs.vertical = true;
            else songs.orientation = Clutter.Orientation.VERTICAL;
            const scroll = new St.ScrollView({
                overlay_scrollbars: false,
                hscrollbar_policy: St.PolicyType.NEVER,
                vscrollbar_policy: St.PolicyType.AUTOMATIC,
                x_expand: true,
            });
            scroll.add_child(songs);
            this._box.add_child(scroll);
            for (const entry of entries) {
                const button = this._createButton(entry.label, () => onDownload([entry]));
                // The name may be cut off in the list: the tooltip shows it in full.
                this._tooltip.attach(button, () => `${entry.label}\n${_("Click to save it in your Music folder")}`);
                songs.add_child(button);
            }
            if (entries.length > Constants.DOWNLOAD_LIST_MAX_ROWS) {
                // Row height incl. the 2px margins above and below (the menu is open, so it can be measured).
                const rowHeight = songs.get_first_child().get_preferred_height(-1)[1] + 4;
                scroll.style = `max-height: ${Math.round(rowHeight * Constants.DOWNLOAD_LIST_MAX_ROWS)}px;`;
            }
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
            this._tooltip.hide();
            this._box?.destroy();
            this._box = null;
        }
    },
);
