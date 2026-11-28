import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";

import * as Constants from "./constants.js";
import { HoverTooltip } from "./tooltip.js";
import { gettext as _, } from "resource:///org/gnome/shell/extensions/extension.js";

// Round button in the shell's "icon-button" style; sizes are in stylesheet.css (.pb-ctl).
export function createIconButton(iconName, iconSize, styleClasses, accessibleName) {
    return new St.Button({
        style_class: `icon-button pb-ctl ${styleClasses}`,
        can_focus: true,
        accessible_name: accessibleName,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Icon({ icon_name: iconName, icon_size: iconSize }),
    });
}

// Controls row in the now playing card: [previous] [play] [next] ... [download] [settings].
export const ControlsBox = GObject.registerClass(
    {
        GTypeName: "PanelBlasterControlsBox",
    },
    class extends St.BoxLayout {
        constructor() {
            super({ style_class: "pb-controls", x_expand: true });

            this._previousbutton = createIconButton(Constants.ICON_BACKWARD, 16, "flat", _("Previous station"));
            this._playbutton = createIconButton(Constants.ICON_PLAY, 20, "default pb-play", _("Play"));
            this._nextbutton = createIconButton(Constants.ICON_FORWARD, 16, "flat", _("Next station"));
            this._downloadbutton = createIconButton(Constants.ICON_DOWNLOAD, 16, "flat", _("Download"));
            this._settingsbutton = createIconButton(Constants.ICON_SETTINGS, 16, "flat", _("Settings"));

            this.add_child(this._previousbutton);
            this.add_child(this._playbutton);
            this.add_child(this._nextbutton);
            this.add_child(new St.Widget({ x_expand: true })); // pushes download / settings to the right
            this.add_child(this._downloadbutton);
            this.add_child(this._settingsbutton);

            // The download button stays reactive while greyed out, so its tooltip can say why.
            this._downloadAvailable = true;
            this._downloadHint = null;
            this._tooltip = new HoverTooltip();
            this._tooltip.attach(this._settingsbutton, () => _("Settings"));
            this._tooltip.attach(this._downloadbutton, () => this._downloadAvailable ? _("Download") : this._downloadHint);
        }

        clear() {
            this._tooltip.hide();
            this.destroy_all_children();
            this._previousbutton = null;
            this._playbutton = null;
            this._nextbutton = null;
            this._downloadbutton = null;
            this._settingsbutton = null;
        }
        _setPlayIcon(iconName, accessibleName) {
            this._playbutton.child.icon_name = iconName;
            this._playbutton.accessible_name = accessibleName;
        }
        statePlaying() { this._setPlayIcon(Constants.ICON_STOP, _("Stop")); }
        stateLoading() { this._setPlayIcon(Constants.ICON_STOP, _("Stop")); }
        stateReady() { this._setPlayIcon(Constants.ICON_PLAY, _("Play")); }
        setOnPlayClicked(onPlayClicked) {
            this._playbutton.connect("clicked", () => onPlayClicked());
        }
        setOnPlayPrevClicked(onPlayPrevClicked) {
            this._previousbutton.connect("clicked", () => onPlayPrevClicked());
        }
        setOnPlayNextClicked(onPlayNextClicked) {
            this._nextbutton.connect("clicked", () => onPlayNextClicked());
        }
        setOnSettingsClicked(onSettingsClicked) {
            this._settingsbutton.connect("clicked", () => onSettingsClicked());
        }
        setOnDownloadClicked(onDownloadClicked) {
            this._downloadbutton.connect("clicked", () => { if (this._downloadAvailable) onDownloadClicked(); });
        }
        // Previous / play / next are greyed out and do nothing while there is no station.
        setPlaybackAvailable(available) {
            for (const button of [this._previousbutton, this._playbutton, this._nextbutton]) {
                button.reactive = available;
                button.can_focus = available;
                button.opacity = available ? 255 : 90;
            }
        }
        // Greyed out (not hidden, so the layout stays the same) when there is nothing it could do.
        // hint: optional text shown as tooltip while greyed out, e.g. how to enable the function.
        setDownloadAvailable(available, hint = null) {
            this._downloadAvailable = available;
            this._downloadHint = available ? null : hint;
            this._downloadbutton.opacity = available ? 255 : 90;
            // No hover highlight while disabled, but still reactive for the tooltip.
            this._downloadbutton.track_hover = available;
            if (!available) this._downloadbutton.remove_style_pseudo_class("hover");
        }
    },
);
