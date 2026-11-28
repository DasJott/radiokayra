import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Gio from "gi://Gio";

import * as Constants from "./constants.js";

import { gettext as _, } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

export const SettingsPageHandler = class SettingsPageHandler {
    constructor(panelBlasterPrefs) {
        this._panelBlasterPrefs = panelBlasterPrefs;
        this._window = panelBlasterPrefs._window;
        this._schema = this._panelBlasterPrefs.getSettings();
    }
    clear() {
        this._settingsGroup = null;
        this._desktopGroup = null;
        this._settingsPage = null;
        this._rows = null;
    }
    createPage() {
        this._settingsPage = new Adw.PreferencesPage();
        this._settingsPage.title = _("Settings");
        this._settingsPage.icon_name = Constants.ICON_SETTINGS;

        this._window.add(this._settingsPage);
        this._rows = [];

        this._settingsGroup = new Adw.PreferencesGroup({ title: _("General") });
        this._desktopGroup = new Adw.PreferencesGroup({ title: _("Desktop Integration") });

        const addSwitch = (group, key, title, subtitle) => {
            const row = new Adw.SwitchRow({ title, subtitle });
            this._schema.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
        };
        const addSpin = (group, key, title, subtitle, upper) => {
            const row = new Adw.SpinRow({ title, subtitle, adjustment: new Gtk.Adjustment({ lower: 1, upper, step_increment: 1 }) });
            this._schema.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
            return row;
        };

        addSwitch(this._settingsGroup, Constants.SCHEMA_SONG_TOOLTIP, _("Show Hover Tooltip"),
            _("Shows the song, artist and station when you hover over the panel icon."));
        addSwitch(this._settingsGroup, Constants.SCHEMA_RIGHTCLICK_SETTINGS, _("Right Click Opens Settings"),
            _("Opens this settings window when you right-click the panel icon."));
        addSwitch(this._settingsGroup, Constants.SCHEMA_RIGHTCLICK_COPYSONG, _("Copy Song on Click"),
            _("Copies the artist and song title to clipboard when you click the now playing area."));
        addSwitch(this._settingsGroup, Constants.SCHEMA_RECORD_SONGS, _("Record Songs"),
            _("Records the songs of the running station while you listen, so you can save the last ones with the download button. Uses some CPU and a little disk space."));
        const maxSongs = addSpin(this._settingsGroup, Constants.SCHEMA_MAX_RECORDED_SONGS, _("Max Recorded Songs"),
            _("How many finished songs are kept for download. Older ones are deleted."), 30);
        // Only matters while recording is on.
        this._schema.bind(Constants.SCHEMA_RECORD_SONGS, maxSongs, 'sensitive', Gio.SettingsBindFlags.GET);
        addSpin(this._settingsGroup, Constants.SCHEMA_PANEL_HEIGHT, _("Max Panel Height"),
            _("The maximum number of stations shown in the popup before a scrollbar appears."), 50);

        addSwitch(this._desktopGroup, Constants.SCHEMA_GNOME_SEARCH, _("GNOME Search Support"),
            _("Search and play your stations using GNOME search."));
        addSwitch(this._desktopGroup, Constants.SCHEMA_NOTIFY_NEW_TRACK, _("Notify on New Track"),
            _("Shows a notification with title, artist and station whenever the station announces a new song."));

        this._settingsPage.add(this._settingsGroup);
        this._settingsPage.add(this._desktopGroup);


      }

}