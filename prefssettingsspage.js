import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Gio from "gi://Gio";

import * as Constants from "./constants.js";

import { ExtensionPreferences, gettext as _, } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

export const SettingsPageHandler = class SettingsPageHandler {
    constructor(panelBlasterPrefs) {
        this._panelBlasterPrefs = panelBlasterPrefs;
        this._window = panelBlasterPrefs._window;
        this._schema = this._panelBlasterPrefs.getSettings();
    }
    clear() {
        this._settingGroup = null;
        this._settingsPage = null;
        this._rows = null;
    }
    createPage() {
        this._settingsPage = new Adw.PreferencesPage();
        this._settingsPage.title = _("Settings");
        this._settingsPage.icon_name = Constants.ICON_SETTINGS;

        this._window.add(this._settingsPage);
        this._rows = [];

        //Settings
        this._settingsGroup = new Adw.PreferencesGroup();

        //HOVER
        this._show_hover_tooltip = new Adw.SwitchRow({
            title: _("Show hover tooltip"),
            subtitle: _("Shows the song, artist, station info when you hover on the radio icon")
        });
        this._schema.bind(Constants.SCHEMA_SONG_TOOLTIP, this._show_hover_tooltip, 'active', Gio.SettingsBindFlags.DEFAULT);
        this._settingsGroup.add(this._show_hover_tooltip);
        //HOVER

        //RIGHT CLICK SETTINGS
        this._right_click_settings = new Adw.SwitchRow({
            title: _("Right click - Settings"),
            subtitle: _("Opens the settings(this) window when you right click on the radio icon.")
        });
        this._schema.bind(Constants.SCHEMA_RIGHTCLICK_SETTINGS, this._right_click_settings, 'active', Gio.SettingsBindFlags.DEFAULT);
        this._settingsGroup.add(this._right_click_settings);
        //RIGHT CLICK SETTINGS

        //CLICK NOW PLAYING TO COPY SONG
        this._right_click_songtitle = new Adw.SwitchRow({
            title: _("Copy Song on Click"),
            subtitle: _("Copies the artist and song title to clipboard when you click the now playing area.")
        });
        this._schema.bind(Constants.SCHEMA_RIGHTCLICK_COPYSONG, this._right_click_songtitle, 'active', Gio.SettingsBindFlags.DEFAULT);
        this._settingsGroup.add(this._right_click_songtitle);
        //CLICK NOW PLAYING TO COPY SONG

        //RECORD SONGS
        this._record_songs = new Adw.SwitchRow({
            title: _("Record songs"),
            subtitle: _("Records the songs of the running station while you listen, so you can save the last ones with the download button. Uses some CPU and a little disk space.")
        });
        this._schema.bind(Constants.SCHEMA_RECORD_SONGS, this._record_songs, 'active', Gio.SettingsBindFlags.DEFAULT);
        this._settingsGroup.add(this._record_songs);
        //RECORD SONGS

        this._panel_height_spin = new Adw.SpinRow({
            title: _("Max Panel Height"),
            subtitle: _("The maximum number of stations shown in the popup before a scrollbar appears."),
            adjustment: new Gtk.Adjustment({
                lower: 1,
                upper: 50,
                step_increment: 1
            })
        });
        //GNOME SEARCH
        this._gnome_search = new Adw.SwitchRow({
            title: _("Gnome Search Support"),
            subtitle: _("Search and play your stations using Gnome search.")
        });
        this._schema.bind(Constants.SCHEMA_GNOME_SEARCH, this._gnome_search, 'active', Gio.SettingsBindFlags.DEFAULT);
        this._settingsGroup.add(this._gnome_search);
        //GNOME SEARCH

        //this._panel_height_spin.value = 220;
        this._schema.bind(Constants.SCHEMA_PANEL_HEIGHT, this._panel_height_spin, 'value', Gio.SettingsBindFlags.DEFAULT);
        this._settingsGroup.add(this._panel_height_spin);

        this._settingsPage.add(this._settingsGroup);


      }

}