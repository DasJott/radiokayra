import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";

import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as Config from "resource:///org/gnome/shell/misc/config.js";

import * as YtdlpHandler from "./ytdlphandler.js";
import * as Utils from "./utils.js";
import * as ChannelBox from "./channelbox.js";
import * as PopControls from "./popcontrols.js";
import * as PopStreamInfo from "./popstreaminfo.js";
import * as PopVolumeControl from "./popvolumecontrol.js";
import * as PopDownloads from "./popdownloads.js";
import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Channels from "./channels.js";
import * as Constants from "./constants.js";
import * as PanelBlaster from "./panelblaster.js";
import * as PanelBlasterSearchProvider from "./searchProvider.js";

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

let panelBlasterPanel;

export const PanelBlasterMenuButton = GObject.registerClass(
    {
        GTypeName: "PanelBlasterMenuButton",
    },
    class PanelBlasterMenuButton extends PanelMenu.Button {
        destroy() {
            this._destroyed = true;
            this._player.stop();
            this._player.disconnectSourceBus();
            this._player.recorder.destroy();

            this._settings.disconnect(this._settings_changed_handler);
            this._settings.disconnect(this._height_changed_handler);
            this.menu.disconnect(this._menu_open_handler);
            this._settings.disconnect(this._search_event_handler);
            this._settings.disconnect(this._record_handler);

            for (const proc of this._downloadProcs) proc.force_exit();
            this._downloadProcs.clear();

            this.setTrayIconStopped();
            this._controlsPopup.clear();
            this._volumeControlPopup.clear();
            this._streamInfoPopup.clear();
            this._downloadListPopup.clear();

            this._controlsPopup = null;
            this._volumeControlPopup = null;
            this._streamInfoPopup = null;
            this._downloadListPopup = null;

            this._trayIcon?.destroy();
            this._trayIcon = null;

            this._channelSection?.destroy();
            this._channelSection = null;

            this._scrollViewMenuSection?.destroy();
            this._scrollViewMenuSection = null;

            this._channelScrollView?.destroy();
            this._channelScrollView = null;

            this._tooltip?.destroy();
            this._tooltip = null;

            if (this._provider !== null) {
                Main.overview.searchController.removeProvider(this._provider);
                this._provider = null;
            }

            super.destroy();
        }
        _updateSquareSize() {
            if (!this._trayIcon) return;
            // The button's own height is unreliable right at login (it was 16 on the very first
            // allocation) and its width lags behind the style, so use the panel height as target.
            const h = Math.round(Main.panel.get_height());
            const iconWidth = Math.round(this._trayIcon.get_preferred_width(-1)[1]);
            if (h <= 0 || iconWidth <= 0) return;

            const pad = Math.max(0, Math.round((h - iconWidth) / 2));
            if (pad === this._pad) return;
            console.log(`${Constants.LOG_PREFIX_EXTENSION} round button: panel h=${h} icon=${iconWidth} pad ${this._pad} -> ${pad}`);
            this._pad = pad;
            this.set_style(`-natural-hpadding: ${pad}px; -minimum-hpadding: ${pad}px;`);
        }
        setTrayIconStopped() {
            this._trayIcon.set_gicon(this._iconStopped);
        }
        setTrayIconPlaying() {
            this._trayIcon.set_gicon(this._iconPlaying);
        }
        openPreferences() {
            this._panelBlasterExtension.openPreferences();
        }

        vfunc_event(event) {
            if (this.menu && event.type() === Clutter.EventType.BUTTON_PRESS) {
                if (event.get_button() === 2 && this._activeChannel !== null) { //Middle click: play / stop
                    this.menu.close();
                    this.onPlayClicked();
                    return Clutter.EVENT_STOP;
                }
                if (event.get_button() === 3) { //Right click: open settings
                    this.menu.close();
                    if (this._settings.get_boolean(Constants.SCHEMA_RIGHTCLICK_SETTINGS))
                        this.openPreferences();
                    return Clutter.EVENT_STOP;
                }
            }
            // Older shells: PanelMenu.Button handles clicks here. Shell 50 no longer implements
            // vfunc_event, and calling super would throw on every single event.
            try {
                return super.vfunc_event(event);
            } catch (_e) {
                return Clutter.EVENT_PROPAGATE;
            }
        }

        _init(extension) {
            super._init(0.0, "PanelBlasterMenuButton");
            this.add_style_class_name("panelblaster-button");
            // Make the button as wide as the panel is high -> a true circle, whatever the panel height.
            // PanelMenu.ButtonBox overrides get_preferred_width(): width = child + 2 * -natural-hpadding
            // (min-width / padding are ignored), so the horizontal padding is what has to be tuned.
            // Inline style beats theme / other extensions' rules. 'height' does not notify on
            // allocation, so watch the allocation instead.
            this.connect("notify::allocation", () => this._updateSquareSize());
            panelBlasterPanel = this;
            this._shellVersion = this.getShellversion();
            this._lastClickedChannelId = "";
            this._panelBlasterExtension = extension;
            this._settings = extension.getSettings();
            this._downloadProcs = new Set();
            this._downloading = false;
            this._path = extension.path;
            this._activeChannel = null;
            this.channelBoxList = [];

            let volume = this._settings.get_double(Constants.SCHEMA_VOLUME_LEVEL);

            this._player = new PanelBlaster.RadioPlayer(volume);
            this._player.setRecordingEnabled(this._settings.get_boolean(Constants.SCHEMA_RECORD_SONGS));
            this._player.recorder.onSongsChanged = () => {
                if (this._downloadListPopup?.visible) this.refreshDownloadList();
            };
            this._record_handler = this._settings.connect("changed::" + Constants.SCHEMA_RECORD_SONGS, () => {
                this._player.setRecordingEnabled(this._settings.get_boolean(Constants.SCHEMA_RECORD_SONGS));
                this.updateDownloadButton();
            });

            //REFRESH CHANNELS EVENT
            this._settings_changed_handler = this._settings.connect("changed::" + Constants.SCHEMA_CHANNELS_CHANGE_EVENT, () => {
                // Rebuild lazily: only flag it here, the list is regenerated when the menu opens.
                this._channelsDirty = true;
                if (this.menu.isOpen) this.addChannels();
            });
            //REFRESH CHANNELS EVENT

            this._iconStopped = Gio.icon_new_for_string(this._path + Constants.ICON_RADIO_OFF_PATH);
            this._iconPlaying = Gio.icon_new_for_string(this._path + Constants.ICON_RADIO_ON_PATH);

            this._trayIcon = new St.Icon({
                gicon: this._iconStopped,
                style_class: "system-status-icon",
                style: "margin: 0; padding: 0;",
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._tooltip = new St.Label({ style_class: 'song-info-panel-tooltip' });
            this.label_actor = this._tooltip;
            Main.layoutManager.addChrome(this._tooltip);

            this.add_child(this._trayIcon);
            // The icon size can change after the first layout (theme / stylesheet applied late at login).
            this._trayIcon.connect("notify::allocation", () => this._updateSquareSize());
            this._trayIcon.connect("style-changed", () => this._updateSquareSize());

            this.initRadioCallbacks();

            //Stream Info Section
            this._streamInfoPopup = new PopStreamInfo.StreamInfoPopup(this._player, this._path, this._settings, this._shellVersion);
            this.menu.addMenuItem(this._streamInfoPopup);
            //Stream Info Section END

            //Controls Section
            this._controlsPopup = new PopControls.ControlsPopup(this._shellVersion);
            this.menu.addMenuItem(this._controlsPopup);
            this._downloadListPopup = new PopDownloads.DownloadListPopup(this._shellVersion);
            this.menu.addMenuItem(this._downloadListPopup);
            //Controls Section END

            //Volume Section
            this._volumeControlPopup = new PopVolumeControl.VolumeControlPopup(this._player, this._settings, this._shellVersion);
            this.menu.addMenuItem(this._volumeControlPopup);
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            //Volume Section END

            this._tooltip.text = "";

            this.hideTooltip();
            this.connect("enter-event", (_widget) => {
                this.showTooltip();
            });
            this.connect("leave-event", (_widget) => {
                this.hideTooltip();
            });


            //Channels Section
            this._channelSection = new PopupMenu.PopupMenuSection();
            this._scrollViewMenuSection = new PopupMenu.PopupMenuSection();

            this._channelScrollView = new St.ScrollView({ overlay_scrollbars: true, });

            this._channelScrollView.add_child(this._channelSection.actor);

            //PANEL HEIGHT EVENT
            this._height_changed_handler = this._settings.connect("changed::" + Constants.SCHEMA_PANEL_HEIGHT, () => {
                this._updateChannelListHeight();
            });
            this._menu_open_handler = this.menu.connect("open-state-changed", (_menu, open) => {
                if (!open) {
                    this._downloadListPopup?.hide();
                    return;
                }
                this.updateDownloadButton();
                if (this._channelsDirty) this.addChannels();
                this._updateChannelListHeight();
            });
            //PANEL HEIGHT EVENT

            this._scrollViewMenuSection.actor.add_child(this._channelScrollView);
            this.menu.addMenuItem(this._scrollViewMenuSection);
            this.addChannels();


            //Channels Section END
            this._controlsPopup.setOnPlayClicked(this.onPlayClicked);
            this._controlsPopup.setOnPlayPrevClicked(this.onPlayPrevClicked);
            this._controlsPopup.setOnPlayNextClicked(this.onPlayNextClicked);
            this._controlsPopup.setOnSettingsClicked(() => { this.menu.close(); this.openPreferences(); });
            this._controlsPopup.setOnDownloadClicked(() => this.toggleDownloadList());
            this.updateDownloadButton();

            this._provider = null;
            if (panelBlasterPanel._settings.get_boolean(Constants.SCHEMA_GNOME_SEARCH))
            {
                this._provider = new PanelBlasterSearchProvider.SearchProvider(extension, this);
                Main.overview.searchController.addProvider(this._provider);
            }

            this._search_event_handler = this._settings.connect("changed::" + Constants.SCHEMA_GNOME_SEARCH, () => {
                let bSearch = panelBlasterPanel._settings.get_boolean(Constants.SCHEMA_GNOME_SEARCH);
                if (bSearch) {
                    if (this._provider !== null) {
                        Main.overview.searchController.removeProvider(this._provider);
                    }
                    this._provider = new PanelBlasterSearchProvider.SearchProvider(extension, this);
                    Main.overview.searchController.addProvider(this._provider);
                }
                else if (this._provider !== null) {
                    Main.overview.searchController.removeProvider(this._provider);
                    this._provider = null;
                }
            });

            this.stateReady();
            this.setTrayIconStopped();
        }
        async addChannels() {
            this._channelsDirty = false;
            const loadToken = (this._channelsLoadToken = (this._channelsLoadToken ?? 0) + 1);
            let channelsReadWrite = new Channels.ChannelsReadWrite(panelBlasterPanel._path);
            let channels = await channelsReadWrite.getChannels();

            // Ignore stale loads (a newer refresh started) or a destroyed button.
            if (loadToken !== this._channelsLoadToken || this._channelSection === null) return;

            let lastPlayedId = panelBlasterPanel._settings.get_string(Constants.SCHEMA_LAST_PLAYED);
            this._channelSection.removeAll();
            this.channelBoxList = [];

            if (channels === null) return;

            for (let i = 0; i < channels.length; ++i) {
                let channelData = channels[i];
                let channelInfo = new Channels.ChannelInfo(
                    channelData.id,
                    channelData.name,
                    channelData.uri,
                    channelData.order,
                    channelData.useYtdlp,
                    false
                );
                let channelBox = new ChannelBox.ChannelBox(channelInfo, this);
                this.channelBoxList.push(channelBox);
                this._addToChannelSection(channelBox);
                if (!Utils.isEmptyString(lastPlayedId) &&
                    lastPlayedId === channelInfo.getId()) {
                    panelBlasterPanel._activeChannel = channelBox;
                    this._streamInfoPopup.setChannelName(channelInfo.getName());
                    this._streamInfoPopup.showThumbnail(channelBox);
                }
            }

            // No saved channel matched: fall back to the first available one.
            if (this._activeChannel === null && this.channelBoxList.length > 0)
                this._activeChannel = this.channelBoxList[0];

            this._updateChannelListHeight();
        }
        _updateChannelListHeight() {
            if (!this._channelScrollView || this.channelBoxList.length === 0) return;

            // Row height is only measurable once the items have a theme node.
            const rowHeight = this.channelBoxList[0].get_preferred_height(-1)[1];
            if (!(rowHeight > 0)) return;

            const maxStations = this._settings.get_int(Constants.SCHEMA_PANEL_HEIGHT);
            this._channelScrollView.style = `max-height: ${Math.round(rowHeight * maxStations)}px;`;
        }
        _addToChannelSection(channelBox) {
            this._channelSection.addMenuItem(channelBox);
        }
        enable() {

        }

        initRadioCallbacks() {
            this._player.setOnError((type, message) => { this.onPlayerError(type, message); });
            this._player.setOnStreamStarted(() => { this.onPlayerStreamStarted(); });
            this._player.setOnStreamEnded(() => { this.onPlayerStreamEnded(); });
            this._player.setOnTagChanged((artist, title) => { this.onPlayerTagChanged(artist, title); });
        }
        onPlayerStreamStarted() {
            if (panelBlasterPanel._activeChannel === null) {
                console.warn("Active Channel is null. This shouldn't happen.")
                return;
            }
            panelBlasterPanel.setTrayIconPlaying();
            panelBlasterPanel._controlsPopup.statePlaying();
            panelBlasterPanel._streamInfoPopup.statePlaying(panelBlasterPanel._activeChannel);
            panelBlasterPanel._player.setVolume(panelBlasterPanel._volumeControlPopup.getVolume());
            panelBlasterPanel.updateDownloadButton();
        }
        onPlayerStreamEnded() {
            panelBlasterPanel.setTrayIconStopped();
            panelBlasterPanel.stateReady();
        }
        onPlayerError(type, message) {
            console.warn(`${Constants.LOG_PREFIX_EXTENSION} ${Constants.LOG_PLAYER_ERROR} [${type}] [${message}]`);
            // Player is stopped on error; don't leave the UI in the loading state.
            panelBlasterPanel.setTrayIconStopped();
            panelBlasterPanel.stateReady();
        }
        onPlayerTagChanged(artist, title) {
            panelBlasterPanel._streamInfoPopup.onNewTag(artist, title);
            panelBlasterPanel.updateToolTip();
        }
        // The playing channel when it is a (non-live) video: that one is downloaded with yt-dlp.
        _playingVideo() {
            const channel = this._activeChannel;
            if (channel && channel._duration !== 0 && !channel._is_live && channel._channelInfo.getUseYtdlp())
                return channel;
            return null;
        }
        // What can be downloaded right now: the playing video itself, or the songs recorded from the station.
        getDownloadEntries() {
            const video = this._playingVideo();
            if (video) return [{ label: video._channelInfo.getName(), url: video._channelInfo.getUri() }];
            return this._player.recorder.songs.map((song) => {
                const minutes = Math.floor(song.duration / 60);
                const seconds = String(Math.floor(song.duration % 60)).padStart(2, "0");
                const name = song.artist === "" ? song.title : `${song.artist} - ${song.title}`;
                return { label: `${name} (${minutes}:${seconds})`, song };
            });
        }
        // The button is greyed out when it could not do anything: videos need yt-dlp, stations need recording.
        updateDownloadButton() {
            if (!this._controlsPopup) return;
            let available;
            let hint = null; // tooltip on the greyed out button, explaining how to enable it
            if (this._playingVideo()) {
                available = GLib.find_program_in_path("yt-dlp") !== null;
                if (!available) hint = _("Install yt-dlp to download videos");
            } else {
                const recordingOn = this._settings.get_boolean(Constants.SCHEMA_RECORD_SONGS);
                available = recordingOn && this._player.recorder.available;
                if (!recordingOn) hint = _("Activate \"Record songs\" in the settings to use this function");
                else if (!available) hint = _("Recording is not available: a GStreamer plugin is missing");
            }
            this._controlsPopup.setDownloadAvailable(available, hint);
            if (!available) this._downloadListPopup?.hide();
        }
        toggleDownloadList() {
            if (this._downloadListPopup.visible) {
                this._downloadListPopup.hide();
                return;
            }
            this.refreshDownloadList();
            this._downloadListPopup.show();
        }
        refreshDownloadList() {
            this._downloadListPopup.setEntries(
                this.getDownloadEntries(),
                (entries) => this.downloadEntries(entries),
                _("No finished song recorded yet"),
            );
        }
        async downloadEntries(entries) {
            this._downloadListPopup.hide();
            this.menu.close();
            const musicDir = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_MUSIC) ?? GLib.get_home_dir();
            const targetDir = GLib.build_filenamev([musicDir, "PanelBlaster"]);
            if (entries.some((entry) => entry.url)) {
                await this._downloadVideo(entries[0], targetDir);
                return;
            }
            for (const entry of entries) {
                try {
                    Main.notify(_("Download finished"), this._player.recorder.saveSong(entry.song, targetDir));
                } catch (error) {
                    console.warn(`${Constants.LOG_PREFIX_EXTENSION} saving song failed:[${error}]`);
                    Main.notify(_("Download failed"), `${entry.label}: ${error.message ?? error}`);
                }
            }
        }
        async _downloadVideo(entry, targetDir) {
            if (this._downloading) {
                Main.notify(_("Download"), _("A download is already running"));
                return;
            }
            this._downloading = true;
            try {
                GLib.mkdir_with_parents(targetDir, 0o755);
                Main.notify(_("Download started"), entry.label);
                const path = await YtdlpHandler.downloadAudio(entry.url, targetDir, this._downloadProcs);
                if (this._destroyed) return;
                if (path) Main.notify(_("Download finished"), path);
                else Main.notify(_("Download failed"), `${entry.label}: ${_("No matching video found")}`);
            } catch (error) {
                console.warn(`${Constants.LOG_PREFIX_EXTENSION} download failed:[${error}]`);
                if (this._destroyed) return;
                Main.notify(_("Download failed"), `${entry.label}: ${error.message ?? error}`);
            } finally {
                this._downloading = false;
            }
        }
        onChannelChanged(channel) {
            panelBlasterPanel._activeChannel = channel;
            panelBlasterPanel._lastClickedChannelId = panelBlasterPanel._activeChannel._channelInfo.getId();

            if (panelBlasterPanel._player.isPlaying()) this._player.stop();

            panelBlasterPanel.stateReady();
            panelBlasterPanel.stateLoadingChannel();

            if (panelBlasterPanel._activeChannel.isResolved()) panelBlasterPanel.playResolvedUrl();
            else YtdlpHandler.getShortChannelJson(panelBlasterPanel._activeChannel, this);
        }
        onPlayClicked() {
            if (panelBlasterPanel._activeChannel === null) return; //"Play Clicked: No active channels!"

            if (panelBlasterPanel._player.isPlaying()) { //Stop if playing
                panelBlasterPanel._player.stop();
                panelBlasterPanel.stateReady();
                panelBlasterPanel.setTrayIconStopped();
            } else { //Play if stopped
                panelBlasterPanel.stateLoadingChannel();
                if (panelBlasterPanel._player.isSourceReady()) //A resolved channel was already playing. Continue.
                    panelBlasterPanel._player.play();
                else if (panelBlasterPanel._activeChannel.isResolved()) //First time play is clicked. It plays last played channel. Source wasn't ready but url is resolved. Likely a non-youtube stream.
                    panelBlasterPanel.playResolvedUrl();
                else  //First time play is clicked. It plays last played channel. Source isn't ready neither the url. Likely a youtube channel.
                    YtdlpHandler.getShortChannelJson(panelBlasterPanel._activeChannel, panelBlasterPanel);

            }
        }
        onPlayNextClicked() {
            panelBlasterPanel._navigateChannel(panelBlasterPanel.findNextChannelBox());

        }
        onPlayPrevClicked() {
            panelBlasterPanel._navigateChannel(panelBlasterPanel.findPrevChannelBox());
        }
        _navigateChannel(channel) {
            let activeChannel = panelBlasterPanel._activeChannel;
            if (channel === null) return;
            // Same channel (e.g. only one in the list): don't switch.
            if (activeChannel !== null && channel._channelInfo.getId() === activeChannel._channelInfo.getId()) return;
            panelBlasterPanel.onChannelChanged(channel);
        }
        onShortChannelJsonSuccess(channelBox, jsonData) {
            if (this._destroyed) return; //yt-dlp returned after the extension was disabled
            if (!Utils.isEmptyString(panelBlasterPanel._lastClickedChannelId) && channelBox._channelInfo.getId() !== panelBlasterPanel._lastClickedChannelId)
                return; //User clicked another channel before yt-dlp returned. Don't do anything!
            panelBlasterPanel._activeChannel.setResolvedUrl(jsonData.url);
            panelBlasterPanel._activeChannel.setIsLive(jsonData.is_live);
            if (!Utils.isEmptyString(jsonData.duration)) panelBlasterPanel._activeChannel.setDuration(jsonData.duration);
            panelBlasterPanel.playResolvedUrl();

            let thumbNailPath = Utils.getConfigPath() + "/" + channelBox._channelInfo.getId();
            if (jsonData.thumbnail) Utils.saveThumbnail(jsonData.thumbnail, thumbNailPath);
            panelBlasterPanel._streamInfoPopup.showThumbnail(channelBox);
            panelBlasterPanel.updateDownloadButton();
        }
        onShortChannelJsonError(errormsg) {
            console.warn(`${Constants.LOG_PREFIX_EXTENSION} ${Constants.LOG_PROCESSED_URL_ERROR}:[${errormsg}]`);
            if (this._destroyed) return;
            // Don't leave the UI stuck in the loading state when yt-dlp fails.
            panelBlasterPanel.setTrayIconStopped();
            panelBlasterPanel.stateReady();
            Main.notify('yt-dlp error', String(errormsg?.message ?? errormsg));
        }
        playResolvedUrl() {
            let url = panelBlasterPanel._activeChannel.getResolvedUrl();
            url = Utils.processSpecialCharacters(url, false);
            panelBlasterPanel._player.changeChannel(url);
            panelBlasterPanel._player.play();
        }
        stateReady() {
            panelBlasterPanel._controlsPopup.stateReady();
            panelBlasterPanel._streamInfoPopup.resetTags();
        }
        stateLoadingChannel() {
            panelBlasterPanel._streamInfoPopup.stateLoading();
            panelBlasterPanel._controlsPopup.stateLoading();
            panelBlasterPanel._settings.set_string(
                Constants.SCHEMA_LAST_PLAYED,
                panelBlasterPanel._activeChannel._channelInfo.getId(),
            );
        }
        findChannelBox(id) {
            for (let i = 0; i < this.channelBoxList.length; ++i) {
                let channelBox = this.channelBoxList[i];
                if (channelBox._channelInfo.id === id) return channelBox;
            }
            return null;
        }
        findPrevChannelBox() {
            if (panelBlasterPanel.channelBoxList.length === 0 || panelBlasterPanel._activeChannel === null)
                return null;
            let activeChannelInfo = panelBlasterPanel._activeChannel._channelInfo;

            for (let i = panelBlasterPanel.channelBoxList.length - 1; i >= 0; --i) {
                let channelBox = panelBlasterPanel.channelBoxList[i];
                if (channelBox._channelInfo.getOrder() < activeChannelInfo.getOrder()) return channelBox;
            }
            return panelBlasterPanel.channelBoxList[panelBlasterPanel.channelBoxList.length - 1];
        }
        findNextChannelBox() {
            if (panelBlasterPanel.channelBoxList.length === 0 || panelBlasterPanel._activeChannel === null)
                return null;
            let activeChannelInfo = panelBlasterPanel._activeChannel._channelInfo;

            for (let i = 0; i < panelBlasterPanel.channelBoxList.length; ++i) {
                let channelBox = panelBlasterPanel.channelBoxList[i];
                if (channelBox._channelInfo.getOrder() > activeChannelInfo.getOrder()) return channelBox;

            }
            return panelBlasterPanel.channelBoxList[0];
        }
        updateToolTip() {
            if (this._tooltip === null)
                return;
            let text = "";
            let artist = panelBlasterPanel._streamInfoPopup._artist;
            let title = panelBlasterPanel._streamInfoPopup._title;
            let channelName = panelBlasterPanel._streamInfoPopup._channelName;
            let isPlaying = panelBlasterPanel._player.isPlaying();

            if (isPlaying) {
                if (!Utils.isEmptyString(artist)) {
                    artist = Utils.processSpecialCharacters(artist, false);
                    text += Utils.truncateString(artist, Constants.MAX_TOOLTIP_WIDTH);
                    text += "\n";
                }

                if (!Utils.isEmptyString(title)) {
                    title = Utils.processSpecialCharacters(title, false);
                    text += Utils.truncateString(title, Constants.MAX_TOOLTIP_WIDTH);
                    text += "\n";
                }
            }

            if (!Utils.isEmptyString(channelName)) {
                channelName = Utils.processSpecialCharacters(channelName, false);
                text += Utils.truncateString(channelName, Constants.MAX_TOOLTIP_WIDTH);
            }
            this._tooltip.text = text;
        }
        showTooltip() {
            if (this._tooltip === null || !panelBlasterPanel._settings.get_boolean(Constants.SCHEMA_SONG_TOOLTIP))
                return;
            this.updateToolTip();
            this._tooltip.opacity = 0;
            this._tooltip.show();

            let [stageX, stageY] = this.get_transformed_position();

            let itemWidth = this.allocation.x2 - this.allocation.x1;
            let tooltipWidth = this._tooltip.get_width();

            let y = stageY + 40;
            let x = Math.floor(stageX + itemWidth / 2 - tooltipWidth / 2);

            let parent = this._tooltip.get_parent();
            let parentWidth = parent.allocation.x2 - parent.allocation.x1;

            if (Clutter.get_default_text_direction() === Clutter.TextDirection.LTR) {
                // stop long tooltips falling off the right of the screen
                x = Math.min(x, parentWidth - tooltipWidth - 6);
                // but whatever happens don't let them fall of the left
                x = Math.max(x, 6);
            }
            else {
                x = Math.max(x, 6);
                x = Math.min(x, parentWidth - tooltipWidth - 6);
            }

            this._tooltip.set_position(x, y);
            this._tooltip.remove_all_transitions();
            this._tooltip.ease({
                opacity: 255,
                duration: 500,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD
            });
        }
        hideTooltip() {
            if (this._tooltip === null)
                return;
            this._tooltip.opacity = 255;

            this._tooltip.remove_all_transitions();
            this._tooltip.ease({
                opacity: 0,
                duration: 500,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => this._tooltip.hide()
            });
        }
        getShellversion() {
            const [major] = Config.PACKAGE_VERSION.split('.');
            return Number.parseInt(major);
        }
        async _buildMenu() { }
    },
);