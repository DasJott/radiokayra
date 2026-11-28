import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Cairo from "cairo";
import St from "gi://St";
import Clutter from "gi://Clutter";

import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as Utils from "./utils.js";
import * as Constants from "./constants.js";
import * as ImageTile from "./imagetile.js";
import { gettext as _, } from "resource:///org/gnome/shell/extensions/extension.js";

// One row of the station list: [logo] [name] [check mark, or an animated equalizer while it plays].
export const ChannelBox = GObject.registerClass(
    class ChannelBox extends PopupMenu.PopupBaseMenuItem {
        constructor(channelInfo, panelBlasterPanel) {
            super({
                reactive: true,
                can_focus: true,
                style_class: "pb-channel-row",
            });
            this._channelInfo = channelInfo;
            this._panelBlasterPanel = panelBlasterPanel;
            this._is_live = false;
            this._duration = 0;
            this._resolvedUrl = "";
            if (this._channelInfo.getUseYtdlp()) {
                this._resolved = false;
            }
            else {
                this._resolvedUrl = this._channelInfo.getUri();
                this._resolved = true;
            }

            this.addThumbnail();
            this._channelLabel = new St.Label({
                style_class: "pb-channel-label",
                x_align: Clutter.ActorAlign.START,
                y_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
            });
            this._channelLabel.text = Utils.processSpecialCharacters(
                this._channelInfo.getName(),
                false,
            );
            this._channelLabel.clutter_text.set_max_length(40);
            this.add_child(this._channelLabel);
            this.label_actor = this._channelLabel;

            // Check mark at the row's end; NONE keeps its space so names stay aligned.
            this.set_child_above_sibling(this._ornamentIcon, null);
            this.setOrnament(PopupMenu.Ornament.NONE);

            // Shown instead of the check mark while the station plays (same place and width).
            this._equalizer = new St.DrawingArea({ style_class: "pb-playing-eq", y_align: Clutter.ActorAlign.CENTER, visible: false });
            this._equalizer.connect("repaint", (area) => this._drawEqualizer(area));
            this._equalizer.connect("notify::mapped", () => this._updateEqualizerTimer());
            this.add_child(this._equalizer);
            this._eqTimer = 0;
            this.connect("destroy", () => this._stopEqualizerTimer());
        }

        _drawEqualizer(area) {
            const cr = area.get_context();
            const [width, height] = area.get_surface_size();
            const color = area.get_theme_node().get_foreground_color();
            const time = GLib.get_monotonic_time() / 1000000;
            const barWidth = Math.max(2, Math.round(width / 5.5));
            const gap = Math.max(1, Math.round(barWidth * 0.66));
            const x0 = (width - (3 * barWidth + 2 * gap)) / 2;
            cr.setSourceRGBA(color.red / 255, color.green / 255, color.blue / 255, color.alpha / 255);
            cr.setLineWidth(barWidth);
            cr.setLineCap(Cairo.LineCap.ROUND);
            const bottom = height - barWidth / 2 - height * 0.08;
            const span = bottom - barWidth / 2 - height * 0.08;
            for (let i = 0; i < 3; i++) {
                const level = 0.3 + 0.7 * Math.abs(Math.sin(time * Constants.EQ_SPEEDS[i] + Constants.EQ_PHASES[i]));
                const x = x0 + i * (barWidth + gap) + barWidth / 2;
                cr.moveTo(x, bottom);
                cr.lineTo(x, Math.min(bottom - level * span, bottom - 0.5));
                cr.stroke();
            }
            cr.$dispose();
        }
        // Repaints only while the menu is open and the equalizer is shown.
        _updateEqualizerTimer() {
            if (this._equalizer.visible && this._equalizer.mapped) {
                if (!this._eqTimer) {
                    this._eqTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
                        this._equalizer.queue_repaint();
                        return GLib.SOURCE_CONTINUE;
                    });
                }
            } else {
                this._stopEqualizerTimer();
            }
        }
        _stopEqualizerTimer() {
            if (this._eqTimer) GLib.source_remove(this._eqTimer);
            this._eqTimer = 0;
        }

        // Ornament is at the end: no start padding (as in PopupImageMenuItem).
        _updateOrnamentStyle() { }

        // animatePlaying: equalizer instead of the check icon; the ornament stays CHECK for screen readers.
        setCurrent(isCurrent, animatePlaying = false) {
            this.setOrnament(isCurrent ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
            const showEqualizer = isCurrent && animatePlaying;
            this._ornamentIcon.visible = !showEqualizer;
            this._equalizer.visible = showEqualizer;
            this._updateEqualizerTimer();
            if (isCurrent) this.add_style_class_name("pb-channel-current");
            else this.remove_style_class_name("pb-channel-current");
        }

        clear() {
            this._thumbnail?.destroy();
            this._thumbnail = null;

            this._channelLabel?.destroy();
            this._channelLabel = null;
        }
        getResolvedUrl() {
            return this._resolvedUrl;
        }
        setResolvedUrl(url) {
            this._resolvedUrl = url;
            this._resolved = true;
        }
        isResolved() { return this._resolved; }
        setIsLive(value) { if (value === "True") this._is_live = true; }
        setDuration(value) { this._duration = value; }
        thumbnailPath() { return Utils.getThumbnailPath(this._channelInfo.getId()); }
        doesThumbnailExist() { return this._hasLogo; }
        // Rounded logo tile; stations without a logo get a neutral tile with a note icon.
        addThumbnail() {
            this._thumbnail = new St.Bin({ style_class: "pb-channel-logo", y_align: Clutter.ActorAlign.CENTER });
            this.refreshThumbnail();
            this.add_child(this._thumbnail);
        }
        // Shows the logo file again, e.g. after it was downloaded.
        refreshThumbnail() {
            if (!this._thumbnail) return;
            this._hasLogo = ImageTile.setTileImage(this._thumbnail, this.thumbnailPath(), Constants.ICON_CHANNEL_THUMB_PLACEHOLDER, 14);
        }

        activate() {
            this._panelBlasterPanel.onChannelChanged(this);
        }
    },
);
