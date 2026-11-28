import GLib from "gi://GLib";
import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";

import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as Constants from "./constants.js";
import { gettext as _, } from "resource:///org/gnome/shell/extensions/extension.js";

export const ControlsPopup = GObject.registerClass(
    {
        GTypeName: "PanelBlasterControlsPopup",
    },
    class extends PopupMenu.PopupBaseMenuItem {
        constructor(shellVersion) {
            super({
                hover: false,
                activate: false,
                can_focus: false,
            });
            // No hover highlight: not a regular menu entry.
            this.track_hover = false;
            this._play_click_handler = null;
            // Three columns: [settings] [prev play next] [download]. The two side cells expand equally, so the
            // playback buttons stay centered; the side icons are aligned to the edges (margins in the CSS).
            this._controlsLayout = new St.BoxLayout({ x_expand: true });
            //Gnome 48 or below? //Alternative: this._controlsLayout.orientation === undefined
            if (shellVersion < 48) this._controlsLayout.vertical = false;
            else this._controlsLayout.orientation = Clutter.Orientation.HORIZONTAL;

            this.add_child(this._controlsLayout);

            // All sizes and distances of the controls are in stylesheet.css (.panelblaster-ctl-*).
            this._settingsbutton = this._createSideIcon(Constants.ICON_SETTINGS, "panelblaster-ctl-left", Clutter.ActorAlign.START);
            this._downloadbutton = this._createSideIcon(Constants.ICON_DOWNLOAD, "panelblaster-ctl-right", Clutter.ActorAlign.END);
            this._controlsLayout.add_child(this._createSideCell(this._settingsbutton));

            this._centerLayout = new St.BoxLayout({ style_class: "panelblaster-ctl-center", y_align: Clutter.ActorAlign.CENTER });
            this._controlsLayout.add_child(this._centerLayout);

            this._previousbutton = new St.Icon({
                icon_name: Constants.ICON_BACKWARD,
                reactive: true,
                track_hover: true,
                style_class: "panelblaster-ctl-btn panelblaster-ctl-prevnext",
                x_align: Clutter.ActorAlign.START,
                x_expand: false,
            });

            this._centerLayout.add_child(this._previousbutton);

            this._playbutton = new St.Icon({
                icon_name: Constants.ICON_PLAY,
                reactive: true,
                track_hover: true,
                style_class: "panelblaster-ctl-btn panelblaster-ctl-play",
                x_align: Clutter.ActorAlign.CENTER,
                x_expand: false,
            });

            this._centerLayout.add_child(this._playbutton);

            this._nextbutton = new St.Icon({
                icon_name: Constants.ICON_FORWARD,
                reactive: true,
                track_hover: true,
                style_class: "panelblaster-ctl-btn panelblaster-ctl-prevnext",
                x_align: Clutter.ActorAlign.END,
                x_expand: false,
            });

            this._centerLayout.add_child(this._nextbutton);

            this._controlsLayout.add_child(this._createSideCell(this._downloadbutton));

            // The download button stays reactive while greyed out, so it can show why it is disabled.
            this._downloadAvailable = true;
            this._downloadHint = null;
            this._hintTooltip = null;
            this._hintTimeoutId = 0;
            this._downloadbutton.connect("enter-event", () => { this._showDownloadHint(); return Clutter.EVENT_PROPAGATE; });
            this._downloadbutton.connect("leave-event", () => { this._hideDownloadHint(); return Clutter.EVENT_PROPAGATE; });
            this._downloadbutton.connect("notify::mapped", () => { if (!this._downloadbutton.mapped) this._hideDownloadHint(); });
            this._downloadbutton.connect("destroy", () => this._hideDownloadHint());
        }

        _createSideIcon(iconName, sideClass, xAlign) {
            return new St.Icon({
                icon_name: iconName,
                reactive: true,
                track_hover: true,
                style_class: `panelblaster-ctl-btn panelblaster-ctl-side ${sideClass}`,
                x_align: xAlign,
                y_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
            });
        }
        _createSideCell(icon) {
            const cell = new St.BoxLayout({ x_expand: true, y_align: Clutter.ActorAlign.CENTER });
            cell.add_child(icon);
            return cell;
        }

        clear() {
            this._hideDownloadHint();
            if (this._play_click_handler) {
                this.disconnect(this._play_click_handler);
                this._play_click_handler = null;
            }

            this._controlsLayout?.destroy();
            this._controlsLayout = null;

            this._playbutton?.destroy();
            this._playbutton = null;
        }
        statePlaying() { this._playbutton.set_icon_name(Constants.ICON_STOP); }
        stateLoading() { this._playbutton.set_icon_name(Constants.ICON_STOP); }
        stateReady() { this._playbutton.set_icon_name(Constants.ICON_PLAY); }
        setOnPlayClicked(onPlayClicked) {
            //Whole row is clickable
            /*this._play_click_handler = this.connect("button-press-event", () => {
                onPlayClicked();
            });*/
            //Uncomment to make only the button clickable
            this._playbutton.connect("button-press-event", () => onPlayClicked());
        }
        setOnPlayNextClicked(onPlayNextClicked) {
            this._nextbutton.connect("button-press-event", () => onPlayNextClicked());
        }
        setOnSettingsClicked(onSettingsClicked) {
            this._connectClick(this._settingsbutton, onSettingsClicked);
        }
        setOnDownloadClicked(onDownloadClicked) {
            this._connectClick(this._downloadbutton, onDownloadClicked, () => this._downloadAvailable);
        }
        // A real click: press and release on the same icon, with the left button. While pressed the icon has
        // the :active style. Leaving the icon cancels the click. isEnabled: optional, clicks are ignored when false.
        _connectClick(icon, callback, isEnabled = () => true) {
            let pressed = false;
            const setPressed = (value) => {
                pressed = value;
                if (value) icon.add_style_pseudo_class("active");
                else icon.remove_style_pseudo_class("active");
            };
            icon.connect("button-press-event", (_actor, event) => {
                if (event.get_button() !== Clutter.BUTTON_PRIMARY) return Clutter.EVENT_PROPAGATE;
                if (!isEnabled()) return Clutter.EVENT_STOP;
                setPressed(true);
                return Clutter.EVENT_STOP;
            });
            icon.connect("button-release-event", (_actor, event) => {
                if (!pressed) return Clutter.EVENT_PROPAGATE;
                setPressed(false);
                if (event.get_button() === Clutter.BUTTON_PRIMARY) callback();
                return Clutter.EVENT_STOP;
            });
            icon.connect("leave-event", () => {
                setPressed(false);
                return Clutter.EVENT_PROPAGATE;
            });
        }
        // Greyed out (not hidden, so the layout stays symmetric) when there is nothing it could do.
        // hint: optional text shown as tooltip while greyed out, e.g. how to enable the function.
        setDownloadAvailable(available, hint = null) {
            this._downloadAvailable = available;
            this._downloadHint = available ? null : hint;
            this._downloadbutton.opacity = available ? 255 : 90;
            // No hover highlight while disabled, but still reactive for the tooltip.
            this._downloadbutton.track_hover = available;
            if (!available) this._downloadbutton.remove_style_pseudo_class("hover");
            if (!this._downloadHint) this._hideDownloadHint();
        }
        _showDownloadHint() {
            if (!this._downloadHint) return;
            this._hideDownloadHint();
            this._hintTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
                this._hintTimeoutId = 0;
                if (!this._downloadHint || !this._downloadbutton?.mapped) return GLib.SOURCE_REMOVE;
                this._hintTooltip = new St.Label({ style_class: "song-info-panel-tooltip", text: this._downloadHint });
                // Top chrome is stacked above the popup menu itself.
                Main.layoutManager.addTopChrome(this._hintTooltip);
                this._hintTooltip.opacity = 0;
                this._hintTooltip.ease({ opacity: 255, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUAD });
                const button = this._downloadbutton;
                const [x, y] = button.get_transformed_position();
                const [, tipW] = this._hintTooltip.get_preferred_width(-1);
                const monitor = Main.layoutManager.findMonitorForActor(button);
                let tx = Math.floor(x + button.width / 2 - tipW / 2);
                if (monitor) tx = Math.max(monitor.x + 6, Math.min(tx, monitor.x + monitor.width - tipW - 6));
                this._hintTooltip.set_position(tx, Math.floor(y + button.height));
                return GLib.SOURCE_REMOVE;
            });
        }
        _hideDownloadHint() {
            if (this._hintTimeoutId) {
                GLib.source_remove(this._hintTimeoutId);
                this._hintTimeoutId = 0;
            }
            if (this._hintTooltip) {
                Main.layoutManager.removeChrome(this._hintTooltip);
                this._hintTooltip.destroy();
                this._hintTooltip = null;
            }
        }
        setOnPlayPrevClicked(onPlayPrevClicked) {
            this._previousbutton.connect("button-press-event", () => onPlayPrevClicked());
        }
    },
);