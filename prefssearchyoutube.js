import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import GLib from "gi://GLib";
import * as Utils from "./utils.js";
import * as YtdlpHandler from "./ytdlphandler.js";
import * as Constants from "./constants.js";
import { SearchAddButton } from "./searchaddbutton.js";
import { SearchDebouncer } from "./searchdebounce.js";
import * as PrefsUi from "./prefsui.js";
import { gettext as _, } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

export const SearchYoutubePageHandler = class ChannelInfo {
    constructor(panelBlasterPrefs) {
        this.panelBlasterPrefs = panelBlasterPrefs;
        this.window = panelBlasterPrefs._window;
        this.proc = null;
        this._addButtons = [];
    }
    clear() {
        this._searchDebouncer?.clear();
        this._searchDebouncer = null;
        // Don't leave yt-dlp running after the settings window is closed.
        try { this.proc?.force_exit(); } catch (e) { /* already finished */ }
        this.proc = null;
    }
    createPage() {
        this.searchPage = new Adw.PreferencesPage();
        this.searchPage.title = _("Youtube");
        this.searchPage.icon_name = Constants.ICON_YOUTUBE_SEARCH_PAGE;
        this.window.add(this.searchPage);

        this.buildContent();
    }
    // Shows the search, or a hint if yt-dlp (required for everything YouTube) is missing.
    buildContent() {
        for (const group of [...(this._layout?.groups ?? []), this.warningGroup]) {
            if (group) this.searchPage.remove(group);
        }
        this._layout = null;
        this.warningGroup = null;
        this._searchDebouncer?.clear();
        this._searchDebouncer = null;
        this._addButtons = [];

        if (GLib.find_program_in_path("yt-dlp") === null) this.buildMissingYtdlpWarning();
        else this.buildSearch();
    }
    buildMissingYtdlpWarning() {
        this.warningGroup = new Adw.PreferencesGroup();
        this.warningGroup.title = _("yt-dlp required");

        const row = new Adw.ActionRow({
            title: _("yt-dlp is not installed"),
            subtitle: _("Install yt-dlp with your package manager and make sure it is in your PATH to search for and play YouTube videos."),
        });
        row.add_prefix(new Gtk.Image({ icon_name: Constants.ICON_WARNING }));

        const recheckButton = new Gtk.Button({
            valign: Gtk.Align.CENTER,
            label: _("Check again"),
        });
        recheckButton.connect('clicked', () => this.buildContent());
        row.add_suffix(recheckButton);

        this.warningGroup.add(row);
        this.searchPage.add(this.warningGroup);
    }
    buildSearch() {
        this._layout = PrefsUi.createSearchLayout(this.searchPage, _("Video name"));
        this.searchEntry = this._layout.entry;
        this._card = this._layout.card;
        this._card.setPlaceholder(_("Search YouTube for videos and live streams and add them to your list."));

        this._layout.button.connect('clicked', () => this.createSearchResult());
        this.searchEntry.connect('activate', () => this.createSearchResult());
        // Search automatically once the user stopped typing.
        this._searchDebouncer = new SearchDebouncer(this.searchEntry, () => this.createSearchResult());
    }
    createSearchResult() {
        this._searchDebouncer?.cancel(); //Explicit search (Enter/button) replaces a pending automatic one
        if (this.searchEntry.get_text().trim().length === 0) return;
        this._card.clear();
        this._addButtons = [];
        this._card.setPlaceholder(_("Searching…"));
        this._layout.setBusy(true);

        try {
            if (this.proc)
                this.proc.force_exit();
        }
        catch(error) {
            console.warn(`${Constants.LOG_PREFIX_YOUTUBE_SEARCH} ${Constants.LOG_ERROR_CREATE_SEARCH_RESULTS}:  [${error}]`);
        }

        this.searchProc = YtdlpHandler.searchYoutube(this.searchEntry.get_text(), this);
    }
    callBackSearchFinished() {
        this._layout?.setBusy(false);
        this._card?.setPlaceholder(_("No videos found."));
    }

    callBackSearchResultLine(searchString, line) {
        //{"channel:":"Lofi Girl", "url:":"https://www.youtube.com/watch?v=HuFYqnbVbzY", "title":"jazz lofi radio 🎷 beats to chill/study to","thumbnail":"https://i.ytimg.com/vi/HuFYqnbVbzY/maxresdefault.jpg", "is_live":True, "duration":"NA", "like_count":26470},
        try {
            let youtubeVideoData = null;
            try { youtubeVideoData = JSON.parse(line); }
            catch(error) {
                console.warn(`${Constants.LOG_PREFIX_YOUTUBE_SEARCH} ${Constants.LOG_ERROR_CALLBACK_RESULTS}:  [${error}] [${line}]`);
                return false;
            }
            if (youtubeVideoData === null) return false;
            // Only single videos: a search also lists channels and playlists ("YoutubeTab"), which can't be played as a station.
            if (youtubeVideoData.ie_key !== "Youtube") return false;

            const known = (value) => !Utils.isEmptyString(value) && value !== "NA";
            const length = youtubeVideoData.live_status === "is_live" ? _("Live")
                : known(youtubeVideoData.duration) ? youtubeVideoData.duration : null;
            const views = youtubeVideoData.view_count > 0
                ? _("Views: ") + youtubeVideoData.view_count.toLocaleString() : null;
            const details = [length, views].filter((part) => part !== null).join(" · ");
            const channel = known(youtubeVideoData.channel) ? youtubeVideoData.channel : "";
            const subtitle = [channel, details].filter((part) => part.length > 0).join("\n");

            // 16:9 like the video thumbnails; loaded in the background, so the window never blocks.
            const tile = PrefsUi.createImageTile(80, 45);
            tile.showUri(youtubeVideoData.thumbnail);

            const addButton = new SearchAddButton(
                () => this.isVideoAdded(youtubeVideoData),
                () => {
                    this.panelBlasterPrefs.channelsChanged = true;
                    this.addYoutubeVideo(youtubeVideoData);
                });
            this._addButtons.push(addButton);
            const row = PrefsUi.createResultRow(youtubeVideoData.title, subtitle, youtubeVideoData.url, tile, addButton);
            this._card.listBox.append(row);
            return true;
        }
        catch (error) {
            console.warn(`${Constants.LOG_PREFIX_YOUTUBE_SEARCH} ${Constants.LOG_ERROR_CALLBACK_RESULTS} 2:  [${error}] [${line}]`);
            return false;
        }
    }

    refreshAddButtons() {
        for (const b of this._addButtons) b.refresh();
    }
    isVideoAdded(youtubeVideoData) {
        const encodedUri = Utils.processSpecialCharacters(youtubeVideoData.url, true);
        return this.panelBlasterPrefs._stationsPageHandler.channelExists(encodedUri);
    }

    addYoutubeVideo(youtubeVideoData) {
        //Encode special characters
        let encodedUri = Utils.processSpecialCharacters(youtubeVideoData.url, true);
        let encodedName = Utils.processSpecialCharacters(youtubeVideoData.title, true);
        let id = Utils.uuidv4();

        //TODO: UPDATE IF ALREADY EXISTS
        if (!this.panelBlasterPrefs._stationsPageHandler.channelExists(encodedUri)) { //new channel, new uri
            Utils.saveThumbnail(youtubeVideoData.thumbnail, Utils.getThumbnailPath(id));
            this.panelBlasterPrefs._stationsPageHandler.addChannelInfo(id, encodedName, encodedUri, true);
        }

    }
}