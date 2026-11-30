import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";
import Pango from "gi://Pango";

import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as Animation from "resource:///org/gnome/shell/ui/animation.js";

import * as Utils from "./utils.js";
import * as Constants from "./constants.js";
import * as ImageTile from "./imagetile.js";
import { HoverTooltip } from "./tooltip.js";
import { gettext as _, } from "resource:///org/gnome/shell/extensions/extension.js";

// The "now playing" card: [cover] [station name, song, controls]. Sizes and colors are in stylesheet.css (.pb-card*).
export const StreamInfoPopup = GObject.registerClass(
    {
        GTypeName: "PanelBlasterStreamInfoPopup",
    },
    class extends PopupMenu.PopupBaseMenuItem {
        constructor(player, extensionPath, settings, shellVersion) {
            super({
                hover: false,
                activate: false,
                can_focus: false,
                style_class: "pb-card-item",
            });
            // No hover highlight: this is an info area, not a regular menu entry.
            this.track_hover = false;
            this._tooltip = new HoverTooltip();
            this._coverPath = null; // logo file shown in the cover
            this._channelName = "";
            this._artist = "";
            this._title = "";
            this._player = player;
            this._extensionPath = extensionPath;
            this._settings = settings;
            this._shellVersion = shellVersion;

            this._card = new St.BoxLayout({ style_class: "pb-card", x_expand: true });
            this.add_child(this._card);

            // Cover, with the loading spinner on top of it.
            this._coverBin = new St.Widget({
                layout_manager: new Clutter.BinLayout(),
                y_align: Clutter.ActorAlign.CENTER,
                reactive: true,
            });
            this._cover = new St.Bin({ style_class: "pb-cover" });
            this._loadingSpinner = new Animation.Spinner(24);
            this._loadingSpinner.set_x_align(Clutter.ActorAlign.CENTER);
            this._loadingSpinner.set_y_align(Clutter.ActorAlign.CENTER);
            this._coverBin.add_child(this._cover);
            this._coverBin.add_child(this._loadingSpinner);
            this._card.add_child(this._coverBin);

            // Right column: text, then the controls (added by setControls()).
            this._infoBox = this._vbox({ style_class: "pb-card-info", x_expand: true, y_align: Clutter.ActorAlign.CENTER });
            this._card.add_child(this._infoBox);

            // Cover and text area show the song as tooltip and copy it when clicked.
            this._textBox = this._vbox({ reactive: true, x_expand: true });
            this._infoBox.add_child(this._textBox);
            for (const area of [this._coverBin, this._textBox]) {
                area.connect("button-press-event", () => this.copySongToClipboard());
                area.connect("enter-event", () => { this.showCopyTooltip(); return Clutter.EVENT_PROPAGATE; });
                area.connect("leave-event", () => { this.hideCopyTooltip(); return Clutter.EVENT_PROPAGATE; });
            }
            this.connect("notify::mapped", () => { if (!this.mapped) this.hideCopyTooltip(); });
            this.connect("destroy", () => this.hideCopyTooltip());

            // Station name, followed by the live icon or the duration of a video.
            const titleRow = new St.BoxLayout({ x_expand: true });
            this._textBox.add_child(titleRow);
            this._channelNameLabel = this._ellipsizedLabel("pb-card-title");
            titleRow.add_child(this._channelNameLabel);
            this._onair = new St.Icon({
                style_class: "pb-card-live",
                icon_size: 14,
                y_align: Clutter.ActorAlign.CENTER,
            });
            titleRow.add_child(this._onair);
            this._durationLabel = new St.Label({ style_class: "pb-card-meta", y_align: Clutter.ActorAlign.CENTER });
            titleRow.add_child(this._durationLabel);

            // Song ("Artist – Title"), or a dimmed status like "No playback".
            this._songLabel = this._ellipsizedLabel("pb-card-song");
            this._textBox.add_child(this._songLabel);

            this.hideOnAir();
            this.hideDuration();
            this.stateReady();
            // Always visible, so the menu does not change height when playback starts.
            this.showThumbnailGeneric();
            this.resetTags();
        }

        _vbox(params) {
            const box = new St.BoxLayout(params);
            //Gnome 48 or below?
            if (this._shellVersion < 48) box.vertical = true;
            else box.orientation = Clutter.Orientation.VERTICAL;
            return box;
        }
        // One line, cut off with "…": the card keeps its height, so the controls never move under the pointer.
        _ellipsizedLabel(styleClass) {
            const label = new St.Label({ style_class: styleClass, x_expand: true, y_align: Clutter.ActorAlign.CENTER });
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            return label;
        }
        setControls(controls) {
            this._infoBox.add_child(controls);
        }

        _songText() {
            if (!Utils.isEmptyString(this._artist) && !Utils.isEmptyString(this._title))
                return `${this._artist} – ${this._title}`;
            return Utils.isEmptyString(this._artist) ? (this._title ?? "") : this._artist;
        }
        showCopyTooltip() {
            if (this._copiedTimeoutId) return; // "Copied" is being shown
            const song = this._songText();
            if (Utils.isEmptyString(song)) return;
            // Always the full song (also when it fits into the card), plus how to copy it.
            const lines = [song];
            if (this._settings?.get_boolean(Constants.SCHEMA_RIGHTCLICK_COPYSONG))
                lines.push(_("Click to copy artist and title"));
            this.hideCopyTooltip();
            this._tooltipTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 600, () => {
                this._tooltipTimeoutId = 0;
                this._showTooltipText(lines.join("\n"));
                return GLib.SOURCE_REMOVE;
            });
        }
        showCopiedTooltip() {
            this.hideCopyTooltip();
            this._showTooltipText(_("Copied"));
            this._copiedTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
                this._copiedTimeoutId = 0;
                this.hideCopyTooltip();
                return GLib.SOURCE_REMOVE;
            });
        }
        _showTooltipText(text) {
            this._tooltip.showText(this, text);
        }
        hideCopyTooltip() {
            for (const key of ["_tooltipTimeoutId", "_copiedTimeoutId"]) {
                if (this[key]) {
                    GLib.source_remove(this[key]);
                    this[key] = 0;
                }
            }
            this._tooltip.hide();
        }
        clear() {
            this.hideCopyTooltip();
            this._card?.destroy();
            this._card = null;
            this._coverBin = null;
            this._cover = null;
            this._loadingSpinner = null;
            this._infoBox = null;
            this._textBox = null;
            this._channelNameLabel = null;
            this._songLabel = null;
            this._onair = null;
            this._durationLabel = null;
        }
        copySongToClipboard() {
            if (!this._settings || !this._settings.get_boolean(Constants.SCHEMA_RIGHTCLICK_COPYSONG))
                return Clutter.EVENT_PROPAGATE;
            let song = this._artist ?? "";
            if (!Utils.isEmptyString(song)) song += " ";
            song += this._title ?? "";
            if (!Utils.isEmptyString(song)) {
                St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, song);
                this.showCopiedTooltip();
            }
            return Clutter.EVENT_STOP;
        }
        statePlaying(channelBox) {
            this._cover.opacity = 255;
            this._loadingSpinner.stop();
            this._loadingSpinner.hide();
            // Playing, but no song info arrived (yet).
            if (Utils.isEmptyString(this._artist) && Utils.isEmptyString(this._title)) this._showNoSong(_("No title"));
            this.showChannel(channelBox);
            if (channelBox._is_live) { this.showOnAir(); this.hideDuration(); }
            else if (channelBox._duration !== 0) { this.showDuration(channelBox); this.hideOnAir(); }
            else { this.hideOnAir(); this.hideDuration(); }

            //Uncomment if you want to do something with the video info
            //YtdlpHandler.getChannelJson_async(channelBox._channelInfo.getId(), channelBox._channelInfo.getUri(), this);
        }
        stateLoading() {
            this._setSongText("");
            this._cover.opacity = 110;
            this._loadingSpinner.play();
            this._loadingSpinner.show();
        }
        stateReady() {
            this._cover.opacity = 255;
            this._loadingSpinner.stop();
            this._loadingSpinner.hide();
            this.hideOnAir();
            this.hideDuration();
        }
        // Dimmed text in the song line when there is no song info; real info is shown normally.
        // An empty line keeps its height (no-break space), so the card does not jump.
        _setSongText(text, dim = false) {
            this._songLabel.text = Utils.isEmptyString(text) ? "\u00A0" : text;
            this._songLabel.opacity = dim ? 150 : 255;
        }
        _showNoSong(text) {
            this._artist = "";
            this._title = "";
            this._setSongText(text, true);
        }
        setChannelName(channelName) {
            this._channelName = channelName;
            this._channelNameLabel.text = Utils.processSpecialCharacters(channelName, false);
        }
        // The station list is empty.
        showNoStations() {
            this.stateReady();
            this.setChannelName(_("No stations"));
            this._showNoSong(_("Add stations in the settings"));
            this.showThumbnailGeneric();
        }
        // Nothing is playing.
        resetTags() {
            this._showNoSong(_("No playback"));
        }
        onNewTag(artist, title) {
            if (Utils.isEmptyString(artist) && Utils.isEmptyString(title)) {
                // The station explicitly sent an empty title.
                this._showNoSong(_("No title"));
                return;
            }
            // Kept complete for copying and the tooltips; only the display is shortened.
            this._artist = artist ?? "";
            this._title = title ?? "";
            this._setSongText(Utils.truncateString(this._songText(), Constants.MAX_SONG_TITLE * 2));
        }
        // Station name and logo.
        showChannel(channelBox) {
            this.setChannelName(channelBox._channelInfo.getName());
            this.showThumbnail(channelBox);
        }
        // Logo and tint are loaded only for another file, or with force after the file changed.
        showThumbnail(channelBox, force = false) {
            const path = channelBox.thumbnailPath();
            if (path === this._coverPath && !force) return;
            this._coverPath = path;
            const shown = ImageTile.setTileImage(this._cover, path, Constants.ICON_CHANNEL_THUMB_PLACEHOLDER, 32);
            this._setCardTint(shown ? ImageTile.getTintColor(path) : null);
        }
        showThumbnailGeneric() {
            this._coverPath = null;
            ImageTile.setTileImage(this._cover, null, Constants.ICON_CHANNEL_THUMB_PLACEHOLDER, 32);
            this._setCardTint(null);
        }
        // A soft gradient in the logo's color; without one the neutral gradient from the stylesheet is used.
        _setCardTint(color) {
            if (!color) {
                this._card.style = null;
                return;
            }
            const rgb = color.join(", ");
            this._card.style = "background-gradient-direction: vertical; " +
                `background-gradient-start: rgba(${rgb}, ${Constants.CARD_TINT_ALPHA}); ` +
                `background-gradient-end: rgba(${rgb}, ${Constants.CARD_TINT_END_ALPHA});`;
        }
        showOnAir() {
            this._onair.gicon = Gio.icon_new_for_string(this._extensionPath + Constants.ICON_RADIO_ON_AIR_PATH);
            this._onair.show();
        }
        hideOnAir() { this._onair.hide(); }
        showDuration(channelBox) {
            const text = formatDuration(channelBox._duration);
            this._durationLabel.text = text;
            this._durationLabel.visible = text !== "";
        }
        hideDuration() {
            this._durationLabel.hide();
        }
    },
);

// Duration as "m:ss" or "h:mm:ss"; "" if unknown. yt-dlp delivers it already formatted ("3:45",
// "1:02:03", or "45" below a minute); plain numbers are seconds.
function formatDuration(value) {
    const text = String(value ?? "").trim();
    if (/^\d+(:\d{1,2}){1,2}$/.test(text)) return text;
    if (!/^\d+(\.\d+)?$/.test(text)) return ""; // "NA", "None", ""
    const total = Math.floor(Number(text));
    if (total <= 0) return "";
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = String(total % 60).padStart(2, "0");
    return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}
