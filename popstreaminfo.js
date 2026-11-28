import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";
import Pango from "gi://Pango";
import GdkPixbuf from "gi://GdkPixbuf";

import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as Animation from "resource:///org/gnome/shell/ui/animation.js";

import * as Utils from "./utils.js";
import * as Constants from "./constants.js";
import { gettext as _, } from "resource:///org/gnome/shell/extensions/extension.js";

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
            });
            // No hover highlight: this is an info area, not a regular menu entry.
            this.track_hover = false;
            this._tooltip = null;
            this._channelName = "";
            this._artist = "";
            this._title = "";
            this._player = player;
            this._extensionPath = extensionPath;
            this._settings = settings;

            this._streamLayout = new St.BoxLayout({
                x_align: Clutter.ActorAlign.CENTER,
                style_class: "layout-box",
                //width: Constants.DEFAULT_PANEL_WIDTH,
            });
            //Gnome 48 or below?
            if (shellVersion < 48) this._streamLayout.vertical = true;
            else this._streamLayout.orientation = Clutter.Orientation.VERTICAL;


            this.add_child(this._streamLayout);

            // Copy the current song to the clipboard when the now playing area is clicked.
            this._copySongHandler = this.connect('button-press-event', () => {
                return this.copySongToClipboard();
            });
            this.connect('enter-event', () => { this.showCopyTooltip(); return Clutter.EVENT_PROPAGATE; });
            this.connect('leave-event', () => { this.hideCopyTooltip(); return Clutter.EVENT_PROPAGATE; });
            this.connect('notify::mapped', () => { if (!this.mapped) this.hideCopyTooltip(); });
            this.connect('destroy', () => this.hideCopyTooltip());

            //Loading info
            this._loadingSpinner = new Animation.Spinner(16);
            this._loadingSpinner.set_x_align(Clutter.ActorAlign.CENTER);
            this._loadingSpinner.set_y_align(Clutter.ActorAlign.CENTER);

            this._loadtxt = new St.Label({
                text: "",
                style: "padding:5px",
                x_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
                reactive: true,
            });
            this._streamLayout.add_child(this._loadtxt);

            //Channel Name
            this._channelNameLabel = new St.Label({
                style_class: Constants.CSS_CHANNEL_NAME_LABEL,
                //y_align: Clutter.ActorAlign.CENTER,
                x_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
                reactive: true,
            });
            //this._artistLabel.clutter_text.set_max_length(90);
            this._channelNameLabel.clutter_text.line_wrap = true;
            this._channelNameLabel.clutter_text.line_wrap_mode = Pango.WrapMode.WORD;
            this._channelNameLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;

            this._streamLayout.add_child(this._channelNameLabel);

            //Stream Thumbnail
            this._thumbnail = new St.Icon({
                icon_size: 100,
                //style: "width: 200px; height: 100px",
                x_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
            });

            this._thumbnail.hide();
            // Bin lets the loading spinner sit on top of the thumbnail without adding height.
            this._thumbnailBin = new St.Widget({
                layout_manager: new Clutter.BinLayout(),
                x_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
            });
            this._thumbnailBin.add_child(this._thumbnail);
            this._thumbnailBin.add_child(this._loadingSpinner);
            this._streamLayout.add_child(this._thumbnailBin);

            //Song duration
            this._durationLabel = new St.Label({
                style_class: Constants.CSS_CHANNEL_NAME_LABEL,
                x_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
                reactive: true,
            });
            this._streamLayout.add_child(this._durationLabel);
            this.hideDuration();

            //Artist Info
            this._artistLabel = new St.Label({
                style_class: Constants.CSS_CHANNEL_NAME_LABEL,
                x_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
                reactive: true,
            });
            //this._artistLabel.clutter_text.set_max_length(90);
            this._artistLabel.clutter_text.line_wrap = true;
            this._artistLabel.clutter_text.line_wrap_mode = Pango.WrapMode.WORD;
            this._artistLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
            this._streamLayout.add_child(this._artistLabel);

            //Song title Info
            this._songLabel = new St.Label({
                style_class: "panelblaster-song-label",
                x_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
                reactive: true,
            });
            this._streamLayout.add_child(this._songLabel);

            //Stream live icon
            this._onair = new St.Icon({
                icon_size: 15,
                //style: "width: 200px; height: 100px",
                x_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
            });
            this._streamLayout.add_child(this._onair);
            this.hideOnAir();
            this.stateReady();
            // Always visible, so the menu does not change height when playback starts.
            this.showThumbnailGeneric();
            this.resetTags();
        }

        showCopyTooltip() {
            if (this._copiedTimeoutId) return; // "Copied" is being shown
            if (!this._settings?.get_boolean(Constants.SCHEMA_RIGHTCLICK_COPYSONG))
                return;
            if (Utils.isEmptyString(this._artist) && Utils.isEmptyString(this._title))
                return;
            this.hideCopyTooltip();
            this._tooltipTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 600, () => {
                this._tooltipTimeoutId = 0;
                this._showTooltipText(_("Click to copy artist and title"));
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
            if (!this._tooltip) {
                this._tooltip = new St.Label({ style_class: "song-info-panel-tooltip" });
                // Top chrome is stacked above the popup menu itself.
                Main.layoutManager.addTopChrome(this._tooltip);
                this._tooltip.opacity = 0;
                this._tooltip.ease({ opacity: 255, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUAD });
            }
            this._tooltip.text = text;
            const [x, y] = this.get_transformed_position();
            const [, tipW] = this._tooltip.get_preferred_width(-1);
            const monitor = Main.layoutManager.findMonitorForActor(this);
            let tx = Math.floor(x + this.width / 2 - tipW / 2);
            if (monitor) tx = Math.max(monitor.x + 6, Math.min(tx, monitor.x + monitor.width - tipW - 6));
            this._tooltip.set_position(tx, Math.floor(y + this.height));
        }
        hideCopyTooltip() {
            for (const key of ["_tooltipTimeoutId", "_copiedTimeoutId"]) {
                if (this[key]) {
                    GLib.source_remove(this[key]);
                    this[key] = 0;
                }
            }
            if (this._tooltip) {
                this._tooltip.remove_all_transitions();
                Main.layoutManager.removeChrome(this._tooltip);
                this._tooltip.destroy();
                this._tooltip = null;
            }
        }
        clear() {
            this.hideCopyTooltip();
            this._streamLayout?.destroy();
            this._streamLayout = null;
            this._onair?.destroy();
            this._onair = null;

            this._channelNameLabel?.destroy();
            this._channelNameLabel = null;

            this._thumbnail?.destroy();
            this._thumbnail = null;

            this._artistLabel?.destroy();
            this._artistLabel = null;

            this._songLabel?.destroy();
            this._songLabel = null;

            this._loadtxt?.destroy();
            this._loadtxt = null;

            this._loadingSpinner?.destroy();
            this._loadingSpinner = null;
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
            this._thumbnail.opacity = 255;
            this._onair.show();
            this._thumbnail.show();
            this._channelNameLabel.show();
            this._songLabel.show();
            this._loadingSpinner.stop();
            this._loadingSpinner.hide();
            this._loadtxt.hide();
            // Playing, but no song info arrived (yet).
            if (Utils.isEmptyString(this._artist) && Utils.isEmptyString(this._title)) this._showNoSong(_("No title"));
            this.showThumbnail(channelBox);
            this.setChannelName(channelBox._channelInfo.getName());
            this.show();
            if (channelBox._is_live) { this.showOnAir(); this.hideDuration(); }
            else if (channelBox._duration !== 0) { this.showDuration(channelBox); this.hideOnAir();}
            else { this.hideOnAir(); this.hideDuration();}

            //Uncomment if you want to do something with the video info
            //YtdlpHandler.getChannelJson_async(channelBox._channelInfo.getId(), channelBox._channelInfo.getUri(), this);
        }
        stateLoading() {
            this._setSongText("");
            this._thumbnail.opacity = 110;
            this._loadingSpinner.play();
            this._loadingSpinner.show();
        }
        stateReady() {
            this._thumbnail.opacity = 255;
            this._onair.show();
            this._thumbnail.show();
            this._channelNameLabel.show();
            this._songLabel.show();
            this._loadtxt.set_text(_("Ready..."));
            this._loadingSpinner.stop();
            this._loadingSpinner.hide();
            this._loadtxt.hide();
        }
        // Dimmed text in the song line when there is no song info; real info is shown normally.
        _setSongText(text, dim = false) {
            this._songLabel.text = text;
            this._songLabel.opacity = dim ? 150 : 255;
            this._songLabel.show();
        }
        _showNoSong(text) {
            this._artist = "";
            this._title = "";
            this._artistLabel.text = "";
            this._artistLabel.hide();
            this._setSongText(text, true);
        }
        setChannelName(channelName) {
            this._channelName = channelName;
            this._channelNameLabel.text = Utils.processSpecialCharacters(
                channelName,
                false,
            );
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
            this._artist = artist;
            this._title = title;

            if (Utils.isEmptyString(artist)) this._artistLabel.hide();
            else {
                artist = Utils.truncateString(artist, Constants.MAX_SONG_TITLE);
                this.show();
                this._artistLabel.show();
            }

            if (Utils.isEmptyString(title)) this._songLabel.hide();
            else {
                title = Utils.truncateString(title, Constants.MAX_SONG_TITLE);
                this.show();
                this._songLabel.show();
            }
            this._artistLabel.text = artist;
            this._songLabel.text = title;
            this._songLabel.opacity = 255;
        }
        doesThumbnailExist(channelBox) {
            let thumbNailPath = Utils.getConfigPath() + "/" + channelBox._channelInfo.getId();
            let thumbNailFile = Gio.file_new_for_path(thumbNailPath);
            return thumbNailFile.query_exists(null);
        }
        showThumbnail(channelBox) {
            this.show();

            if (this.doesThumbnailExist(channelBox)) {
                try {
                    let thumbNailPath = Utils.getConfigPath() + "/" + channelBox._channelInfo.getId();
                    this._thumbnail.gicon = Gio.icon_new_for_string(thumbNailPath);
                    this._thumbnail.show();
                    const pixbuf = GdkPixbuf.Pixbuf.new_from_file(thumbNailPath);
                    const width = pixbuf.get_width();
                    const height = pixbuf.get_height();
                    // Fit by the longer side so wide images never overflow the menu width.
                    if (width >= height) this._thumbnail.set_scale(1, height / width);
                    else this._thumbnail.set_scale(width / height, 1);
                    this._thumbnail.set_pivot_point(0.5, 0.5);
                }
                catch (error) {
                    console.warn(`${Constants.LOG_PREFIX_POPUPS} ${Constants.LOG_SHOW_THUMBNAIL_ERROR}:[${error}]`);
                    this.showThumbnailGeneric();
                }
            }
            else { this.showThumbnailGeneric(); }
        }
        showThumbnailGeneric() {
            this._thumbnail.set_icon_name(Constants.ICON_CHANNEL_THUMB_PLACEHOLDER);
            this._thumbnail.set_scale(1, 1);
            this._thumbnail.set_pivot_point(1, 1);
        }
        showOnAir() {
            let onAirPath = this._extensionPath + Constants.ICON_RADIO_ON_AIR_PATH;
            this._onair.gicon = Gio.icon_new_for_string(onAirPath);
            this._onair.show();
            const pixbuf = GdkPixbuf.Pixbuf.new_from_file(onAirPath);

            const width = pixbuf.get_width();
            const height = pixbuf.get_height();

            this._onair.set_scale(width / height, 1);
            this._onair.set_pivot_point(0.5, 0.5);
        }
        hideOnAir() { this._onair.hide(); }
        showDuration(channelBox) {
            this._durationLabel.text = channelBox._duration.toString();
            this._durationLabel.show();
        }
        hideDuration() {
            this._durationLabel.hide();
        }
    },
);
