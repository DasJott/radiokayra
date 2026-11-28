import Adw from "gi://Adw";
import GLib from 'gi://GLib';
import Gio from "gi://Gio";
import Soup from 'gi://Soup?version=3.0';
import * as Utils from "./utils.js";
import * as Constants from "./constants.js";
import { SearchAddButton } from "./searchaddbutton.js";
import { SearchDebouncer } from "./searchdebounce.js";
import * as PrefsUi from "./prefsui.js";
import { gettext as _, } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

export const SearchRadioPageHandler = class ChannelInfo {
    constructor(panelBlasterPrefs) {
        this._panelBlasterPrefs = panelBlasterPrefs;
        this._addButtons = [];
        this._window = panelBlasterPrefs._window;
        this._httpSession = new Soup.Session({
            user_agent: "PanelBlaster",
            timeout: 10
        });
        this.setServer();
    }
    clear() {
        this._searchDebouncer?.clear();
        this._searchDebouncer = null;
        this._httpSession = null;
    }
    createPage() {
        this._searchPage = new Adw.PreferencesPage();
        this._searchPage.title = _("Radio");
        this._searchPage.icon_name = Constants.ICON_RADIO_SEARCH_PAGE;
        this._window.add(this._searchPage);

        this._layout = PrefsUi.createSearchLayout(this._searchPage, _("Channel name"));
        this._searchEntry = this._layout.entry;
        this._card = this._layout.card;
        this._card.setPlaceholder(_("Search the radio-browser.info directory and add stations to your list."));

        this._layout.button.connect('clicked', () => this.createSearchResult());
        this._searchEntry.connect('activate', () => this.createSearchResult());
        // Search automatically once the user stopped typing.
        this._searchDebouncer = new SearchDebouncer(this._searchEntry, () => this.createSearchResult());
    }
    createSearchResult() {
        this._searchDebouncer?.cancel(); //Explicit search (Enter/button) replaces a pending automatic one
        this._card.clear();
        this._addButtons = [];
        this._searchToken = {}; //Identifies the current search; older responses are dropped
        this._searchRetries = 0;
        if (this._searchEntry.get_text().trim().length === 0) {
            this._card.setPlaceholder(_("Search the radio-browser.info directory and add stations to your list."));
            this._layout.setBusy(false);
            return;
        }
        this._card.setPlaceholder(_("Searching…"));
        this._layout.setBusy(true);
        this.search();
    }
    search() {
        let input = this._searchEntry.get_text();
        if (input !== null && input.trim().length > 0) {
            if (!this.server) {
                // Server not resolved yet; retry once DNS resolution completes.
                this.setServer(() => this.search(), () => this.retrySearch());
                return;
            }
            const token = this._searchToken;
            // Most voted first (the default order is by name, which puts names starting with "-" or "_" on top),
            // and without stations that failed radio-browser's last check.
            let params = {
                limit: `${Constants.MAX_RADIO_SEARCH_RESULTS}`,
                order: "votes",
                reverse: "true",
                hidebroken: "true",
            };
            let message = Soup.Message.new_from_encoded_form(
                'POST',
                "http://" + this.server + "/json/stations/byname/" + encodeURIComponent(input),
                Soup.form_encode_hash(params)
            );
            this._httpSession.send_and_read_async(
                message, GLib.PRIORITY_DEFAULT, null,
                (_httpSession, result) => {
                    try {
                        let bytes = _httpSession.send_and_read_finish(result);
                        // A newer search replaced this one: don't mix its results into the new list.
                        if (token !== this._searchToken) return;
                        if (message.get_status() !== Soup.Status.OK) {
                            this.retrySearch();
                            return;
                        }
                        let decoder = new TextDecoder('utf-8');
                        let response = decoder.decode(bytes.get_data());
                        let jsonResponse = JSON.parse(response);
                        this._layout.setBusy(false);
                        if (jsonResponse.length > 0) {
                            for (let i = 0; i < jsonResponse.length; i++) {
                                this.addSearchRow(jsonResponse[i]);
                            }
                        } else {
                            console.debug(`${Constants.LOG_PREFIX_RADIO_SEARCH} ${Constants.LOG_ERROR_JSON_EMPTY}`);
                            this._card.setPlaceholder(_("No stations found."));
                        }
                    } catch (e) {
                        console.debug(`${Constants.LOG_PREFIX_RADIO_SEARCH} [${e}]`);
                        if (token === this._searchToken) this.retrySearch();
                    }
                }
            );
        }
    }
    retrySearch() {
        // Pick a different server and retry, up to a bounded number of attempts.
        this._searchRetries = (this._searchRetries ?? 0) + 1;
        if (this._searchRetries > Constants.MAX_RADIO_SEARCH_RETRIES) {
            console.warn(`${Constants.LOG_PREFIX_RADIO_SEARCH} giving up after ${Constants.MAX_RADIO_SEARCH_RETRIES} retries`);
            this._searchRetries = 0;
            this._layout.setBusy(false);
            this._card.setPlaceholder(_("The search failed. Please check your internet connection."));
            return;
        }
        this.server = null;
        this.setServer(() => this.search(), () => this.retrySearch());
    }
    // onError: called when the server could not be resolved (no network, DNS failure).
    setServer(onReady, onError) {
        if (this.server) { if (onReady) onReady(); return; }
        const res = Gio.Resolver.get_default();
        res.lookup_by_name_async(Constants.RADIO_SEARCH_SERVER_URL, null,
            (source, result) => {
                try {
                    const values = source.lookup_by_name_finish(result);
                    const value = values[Math.floor(Math.random() * values.length)];
                    // Resolve the hostname asynchronously so the UI never blocks on reverse DNS.
                    source.lookup_by_address_async(value, null, (src, addrResult) => {
                        try {
                            this.server = src.lookup_by_address_finish(addrResult);
                            if (onReady) onReady();
                        } catch (e) {
                            console.warn(`${Constants.LOG_PREFIX_RADIO_SEARCH} [${e}]`);
                            if (onError) onError();
                        }
                    });
                } catch (e) {
                    console.warn(`${Constants.LOG_PREFIX_RADIO_SEARCH} [${e}]`);
                    if (onError) onError();
                }
            });
    }
    addSearchRow(apiStation) {
        try {
            const details = [
                apiStation.country,
                apiStation.codec,
                apiStation.bitrate ? `${apiStation.bitrate} kb/s` : null,
            ].filter((part) => !Utils.isEmptyString(part)).join(" · ");
            const tags = (apiStation.tags ?? "").split(",").map((tag) => tag.trim()).filter((tag) => tag.length > 0)
                .slice(0, 6).join(", ");

            const tile = PrefsUi.createImageTile(44, 44);
            const favicon = apiStation.favicon;
            if (favicon && !favicon.endsWith('/')) tile.showUri(favicon);

            const addButton = new SearchAddButton(
                () => this.isChannelAdded(apiStation),
                () => {
                    this._panelBlasterPrefs.channelsChanged = true;
                    this.addChannel(apiStation);
                });
            this._addButtons.push(addButton);
            const row = PrefsUi.createResultRow(apiStation.name, tags ? `${details}\n${tags}` : details,
                apiStation.url, tile, addButton);
            this._card.listBox.append(row);
        } catch (e) { console.debug(`${Constants.LOG_PREFIX_RADIO_SEARCH} ${Constants.LOG_ERROR_ADD_SEARCH_ROW} [${e}]`); }
    }

    refreshAddButtons() {
        for (const b of this._addButtons) b.refresh();
    }
    isChannelAdded(channel) {
        const encodedUri = Utils.processSpecialCharacters(channel.url_resolved, true);
        return this._panelBlasterPrefs._stationsPageHandler.channelExists(encodedUri);
    }

    addChannel(channel) {
        //Encode special characters
        let encodedUri = Utils.processSpecialCharacters(channel.url_resolved, true);
        let encodedName = Utils.processSpecialCharacters(channel.name, true);
        let id = Utils.isEmptyString(channel.stationuuid) ? Utils.uuidv4() : channel.stationuuid;

        //TODO: UPDATE IF ALREADY EXISTS

        if (!this._panelBlasterPrefs._stationsPageHandler.channelExists(encodedUri)) { //new channel, new uri
            if (channel.favicon && !channel.favicon.endsWith('/'))
                Utils.saveThumbnail(channel.favicon, Utils.getThumbnailPath(id));
            this._panelBlasterPrefs._stationsPageHandler.addChannelInfo(id, encodedName, encodedUri, false);
        }
    }
}