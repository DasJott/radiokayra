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
import * as Logos from "./logos.js";

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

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
            this._settings.disconnect(this._max_songs_handler);
            this._trackSource?.destroy();
            this._trackSource = null;
            St.Settings.get().disconnect(this._animations_handler);

            if (this._channelsRebuildId) GLib.source_remove(this._channelsRebuildId);
            Logos.destroy();
            for (const proc of this._downloadProcs) proc.force_exit();
            this._downloadProcs.clear();

            this.setTrayIconStopped();
            this._setPlayingChannel("");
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
            super._init(0.5, "PanelBlasterMenuButton"); // menu centered below the button
            // GNOME 50+ opens the menu with a click gesture on any button: leave middle / right click to vfunc_event.
            this._clickGesture?.set_required_button(Clutter.BUTTON_PRIMARY);
            this.add_style_class_name("panelblaster-button");
            // Equalizer or plain check mark at the playing station follows the system's animation setting.
            this._animations_handler = St.Settings.get().connect("notify::enable-animations", () => this._markActiveChannel());
            // Make the button as wide as the panel is high -> a true circle, whatever the panel height.
            // PanelMenu.ButtonBox overrides get_preferred_width(): width = child + 2 * -natural-hpadding
            // (min-width / padding are ignored), so the horizontal padding is what has to be tuned.
            // Inline style beats theme / other extensions' rules. 'height' does not notify on
            // allocation, so watch the allocation instead.
            this.connect("notify::allocation", () => this._updateSquareSize());
            panelBlasterPanel = this;
            this._shellVersion = this.getShellversion();
            this._playingChannelId = "";
            this._sourceChannelId = null; // the station whose stream the player holds
            this._logoAttempts = new Map(); // station id -> time of the last try to fetch its logo
            this._trackSource = null; // notification source for "new track" notifications
            this._trackNotification = null;
            this._lastNotifiedTrack = null;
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
            this._player.recorder.setMaxSongs(this._settings.get_int(Constants.SCHEMA_MAX_RECORDED_SONGS));
            this._max_songs_handler = this._settings.connect("changed::" + Constants.SCHEMA_MAX_RECORDED_SONGS, () => {
                this._player.recorder.setMaxSongs(this._settings.get_int(Constants.SCHEMA_MAX_RECORDED_SONGS));
            });
            this._player.recorder.onSongsChanged = () => {
                if (this._downloadListPopup?.visible) this.refreshDownloadList();
            };
            this._record_handler = this._settings.connect("changed::" + Constants.SCHEMA_RECORD_SONGS, () => {
                this._player.setRecordingEnabled(this._settings.get_boolean(Constants.SCHEMA_RECORD_SONGS));
                this.updateDownloadButton();
            });

            //REFRESH CHANNELS EVENT
            // Rebuilt also while the menu is closed (a deleted playing station must stop); bursts, e.g. while
            // sorting in the preferences, are merged.
            this._channelsRebuildId = 0;
            this._settings_changed_handler = this._settings.connect("changed::" + Constants.SCHEMA_CHANNELS_CHANGE_EVENT, () => {
                if (this._channelsRebuildId) GLib.source_remove(this._channelsRebuildId);
                this._channelsRebuildId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
                    this._channelsRebuildId = 0;
                    this.addChannels();
                    return GLib.SOURCE_REMOVE;
                });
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

            //Now playing card: cover, station, song and the controls
            this._streamInfoPopup = new PopStreamInfo.StreamInfoPopup(this._player, this._path, this._settings, this._shellVersion);
            this.menu.addMenuItem(this._streamInfoPopup);
            this._controlsPopup = new PopControls.ControlsBox();
            this._streamInfoPopup.setControls(this._controlsPopup);
            this._downloadListPopup = new PopDownloads.DownloadListPopup(this._shellVersion);
            this.menu.addMenuItem(this._downloadListPopup);
            //Now playing card END

            //Volume Section
            this._volumeControlPopup = new PopVolumeControl.VolumeControlPopup(this._player, this._settings, this._shellVersion);
            this.menu.addMenuItem(this._volumeControlPopup);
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

            // The station list sits in its own rounded box (.pb-channel-list) instead of below a separator line.
            // No overlay scrollbar: it gets its own lane, so the hover highlight of the rows does not run under it.
            this._channelScrollView = new St.ScrollView({ style_class: "pb-channel-list", overlay_scrollbars: false, });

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
                this._fetchMissingLogos(this.channelBoxList, false);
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
            const loadToken = (this._channelsLoadToken = (this._channelsLoadToken ?? 0) + 1);
            let channelsReadWrite = new Channels.ChannelsReadWrite(panelBlasterPanel._path);
            let channels = await channelsReadWrite.getChannels();

            // Ignore stale loads (a newer refresh started) or a destroyed button.
            if (loadToken !== this._channelsLoadToken || this._channelSection === null) return;

            let lastPlayedId = panelBlasterPanel._settings.get_string(Constants.SCHEMA_LAST_PLAYED);
            this._channelSection.removeAll();
            this.channelBoxList = [];

            if (channels === null) return;

            let lastPlayed = null;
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
                    lastPlayedId === channelInfo.getId())
                    lastPlayed = channelBox;
            }

            // Find the active station in the new list: last played, the previous one, the first one. A deleted
            // active station is stopped (also while loading) and the first one is selected, not played.
            const previousId = this._activeChannel?._channelInfo.getId() ?? null;
            const removed = previousId !== null && this.findChannelBox(previousId) === null;
            const active = removed
                ? this.channelBoxList[0] ?? null
                : lastPlayed ?? this.findChannelBox(previousId) ?? this.channelBoxList[0] ?? null;
            this._activeChannel = active;
            if (removed) {
                this._player.stop();
                this.setTrayIconStopped();
                this.stateReady();
                this._settings.set_string(Constants.SCHEMA_LAST_PLAYED, active?._channelInfo.getId() ?? "");
            }
            if (active === null) {
                this._showNoStations();
            } else if (removed || lastPlayed !== null || !this._player.isPlaying()) {
                this._streamInfoPopup.showChannel(active);
                if (!this._player.isPlaying()) this._streamInfoPopup.resetTags(); // replaces "no stations"
            }
            this._controlsPopup.setPlaybackAvailable(active !== null);
            this._markActiveChannel();
            // First start: fetch the logos of the default stations right away.
            if (channelsReadWrite.createdFromDefaults) this._fetchMissingLogos(this.channelBoxList, false);

            this._updateChannelListHeight();
        }
        // Fetches missing logos one after the other: once per session, or with retry again after a minute.
        async _fetchMissingLogos(channelBoxes, retry) {
            for (const box of channelBoxes) {
                if (!box) continue;
                const id = box._channelInfo.getId();
                const last = this._logoAttempts.get(id);
                if (last !== undefined && (!retry || GLib.get_monotonic_time() - last < 60 * GLib.USEC_PER_SEC)) continue;
                if (box.doesThumbnailExist()) continue;
                this._logoAttempts.set(id, GLib.get_monotonic_time());
                const saved = await Logos.fetchLogo(box._channelInfo, box.thumbnailPath());
                if (this._destroyed) return;
                if (saved) this._onLogoSaved(id);
            }
        }
        // A logo was saved: show it in the list row and, for the current station, in the card.
        _onLogoSaved(id) {
            const box = this.findChannelBox(id); // the list may have been rebuilt meanwhile
            if (!box) return;
            box.refreshThumbnail();
            if (this._activeChannel?._channelInfo.getId() === id) this._streamInfoPopup.showThumbnail(box, true);
        }
        // No stations at all: say so in the card, and offer a way to add some in the list.
        _showNoStations() {
            this._streamInfoPopup.showNoStations();
            const item = new PopupMenu.PopupMenuItem(_("Add stations…"));
            item.connect("activate", () => this.openPreferences());
            this._channelSection.addMenuItem(item);
        }
        _updateChannelListHeight() {
            if (!this._channelScrollView || this.channelBoxList.length === 0) return;

            // Row height is only measurable once the items have a theme node.
            const rowHeight = this.channelBoxList[0].get_preferred_height(-1)[1];
            if (!(rowHeight > 0)) return;

            const maxStations = this._settings.get_int(Constants.SCHEMA_PANEL_HEIGHT);
            this._channelScrollView.style = `max-height: ${Math.round(rowHeight * maxStations)}px;`;
        }
        // By id: _activeChannel may still be a row of the old list.
        _markActiveChannel() {
            const activeId = this._activeChannel?._channelInfo.getId() ?? null;
            const animate = St.Settings.get().enable_animations;
            for (const channelBox of this.channelBoxList) {
                const id = channelBox._channelInfo.getId();
                channelBox.setCurrent(id === activeId, animate && id === this._playingChannelId);
            }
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
            panelBlasterPanel._setPlayingChannel(panelBlasterPanel._activeChannel._channelInfo.getId());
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
            panelBlasterPanel._notifyNewTrack(artist, title);
        }
        // One notification, updated per new song (stations repeat their tags); not while the menu is open.
        _notifyNewTrack(artist, title) {
            if (!this._settings.get_boolean(Constants.SCHEMA_NOTIFY_NEW_TRACK)) return;
            if (Utils.isEmptyString(artist) && Utils.isEmptyString(title)) return;
            const channel = this._activeChannel;
            const track = `${channel?._channelInfo.getId()}\u0000${artist}\u0000${title}`;
            if (track === this._lastNotifiedTrack) return;
            this._lastNotifiedTrack = track;
            if (this.menu.isOpen) return;

            const appIcon = Gio.icon_new_for_string(this._path + Constants.ICON_RADIO_ON_PATH);
            const gicon = channel?.doesThumbnailExist() ? Gio.FileIcon.new(Gio.File.new_for_path(channel.thumbnailPath())) : appIcon;
            const songTitle = Utils.processSpecialCharacters(Utils.isEmptyString(title) ? artist : title, false);
            const body = [Utils.isEmptyString(title) ? "" : artist, channel?._channelInfo.getName() ?? ""]
                .filter((line) => !Utils.isEmptyString(line))
                .map((line) => Utils.processSpecialCharacters(line, false))
                .join(" · "); // the banner shows a single line

            if (!this._trackSource) {
                this._trackSource = new MessageTray.Source({ title: "PanelBlaster", icon: appIcon });
                // The tray destroys a source once its last notification is gone.
                this._trackSource.connect("destroy", () => {
                    this._trackSource = null;
                    this._trackNotification = null;
                });
                Main.messageTray.add(this._trackSource);
            }
            if (this._trackNotification) {
                // Replace the content; acknowledged = false shows the banner again.
                this._trackNotification.title = songTitle;
                this._trackNotification.body = body;
                this._trackNotification.gicon = gicon;
                this._trackNotification.acknowledged = false;
                return;
            }
            this._trackNotification = new MessageTray.Notification({ source: this._trackSource, title: songTitle, body, gicon });
            this._trackNotification.connect("destroy", () => { this._trackNotification = null; });
            this._trackSource.addNotification(this._trackNotification);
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
            const channel = this._activeChannel;
            if (channel && channel._is_live && channel._channelInfo.getUseYtdlp()) {
                // An endless stream: there is no file to download, and it has no song titles to record songs by.
                available = false;
                hint = _("Live streams can't be downloaded");
            } else if (this._playingVideo()) {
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
                Main.notify(_("Download failed"), `${entry.label}: ${this._ytdlpErrorText(error)}`);
            } finally {
                this._downloading = false;
            }
        }
        onChannelChanged(channel) {
            panelBlasterPanel._activeChannel = channel;
            panelBlasterPanel._streamInfoPopup.showChannel(channel); // right away, not only once it plays
            panelBlasterPanel._player.stop();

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
                // After a failed switch (e.g. yt-dlp error) the player still holds the previous station.
                const activeId = panelBlasterPanel._activeChannel._channelInfo.getId();
                if (panelBlasterPanel._player.isSourceReady() && panelBlasterPanel._sourceChannelId === activeId)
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
            if (!panelBlasterPanel._isActive(channelBox)) return; //User chose another channel before yt-dlp returned
            panelBlasterPanel._activeChannel.setResolvedUrl(jsonData.url);
            panelBlasterPanel._activeChannel.setIsLive(jsonData.is_live);
            if (!Utils.isEmptyString(jsonData.duration)) panelBlasterPanel._activeChannel.setDuration(jsonData.duration);
            panelBlasterPanel.playResolvedUrl();

            const id = channelBox._channelInfo.getId();
            Logos.downloadImage(jsonData.thumbnail, channelBox.thumbnailPath()).then((saved) => {
                if (saved && !panelBlasterPanel._destroyed) panelBlasterPanel._onLogoSaved(id);
            });
            panelBlasterPanel.updateDownloadButton();
        }
        onShortChannelJsonError(channelBox, error) {
            console.warn(`${Constants.LOG_PREFIX_EXTENSION} ${Constants.LOG_PROCESSED_URL_ERROR}:[${error}]`);
            if (this._destroyed) return;
            if (!panelBlasterPanel._isActive(channelBox)) return; // another station may already play

            panelBlasterPanel.setTrayIconStopped();
            panelBlasterPanel.stateReady();
            Main.notify(_("Playback failed"), `${channelBox._channelInfo.getName()}: ${this._ytdlpErrorText(error)}`);
        }
        // A yt-dlp request still belongs to the selected station (it may have changed or been deleted meanwhile).
        _isActive(channelBox) {
            return channelBox._channelInfo.getId() === this._activeChannel?._channelInfo.getId();
        }
        // yt-dlp's error line, with a hint when yt-dlp looks outdated.
        _ytdlpErrorText(error) {
            const { message, outdated } = YtdlpHandler.describeError(error?.message ?? error);
            let text = message || _("yt-dlp failed");
            if (outdated) text += "\n" + _("yt-dlp is probably outdated. Please update it.");
            return text;
        }
        playResolvedUrl() {
            let url = panelBlasterPanel._activeChannel.getResolvedUrl();
            url = Utils.processSpecialCharacters(url, false);
            panelBlasterPanel._player.changeChannel(url);
            panelBlasterPanel._sourceChannelId = panelBlasterPanel._activeChannel._channelInfo.getId();
            panelBlasterPanel._player.play();
        }
        // Tells the preferences which station plays (they show an animation at it). Only written on change.
        _setPlayingChannel(id) {
            this._playingChannelId = id;
            if (this._settings.get_string(Constants.SCHEMA_PLAYING_CHANNEL) !== id)
                this._settings.set_string(Constants.SCHEMA_PLAYING_CHANNEL, id);
            this._markActiveChannel();
        }
        stateReady() {
            panelBlasterPanel._setPlayingChannel("");
            panelBlasterPanel._controlsPopup.stateReady();
            // Also stops the spinner, undims the cover and hides the live icon / duration.
            panelBlasterPanel._streamInfoPopup.stateReady();
            panelBlasterPanel._streamInfoPopup.resetTags();
        }
        stateLoadingChannel() {
            panelBlasterPanel._lastNotifiedTrack = null; // a new start announces the running song again
            panelBlasterPanel._streamInfoPopup.stateLoading();
            panelBlasterPanel._controlsPopup.stateLoading();
            panelBlasterPanel._settings.set_string(
                Constants.SCHEMA_LAST_PLAYED,
                panelBlasterPanel._activeChannel._channelInfo.getId(),
            );
            panelBlasterPanel._fetchMissingLogos([panelBlasterPanel._activeChannel], true);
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