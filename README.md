- [Introduction](#introduction)
- [Requirements](#requirements)
- [Installation](#installation)
- [The Menu](#the-menu)
  - [Panel Icon](#panel-icon)
  - [Now Playing](#now-playing)
  - [Station List](#station-list)
  - [Recording Songs](#recording-songs)
- [Managing Stations](#managing-stations)
- [Station Search](#station-search)
  - [Radio](#radio)
  - [Youtube](#youtube)
- [Gnome Search](#gnome-search)
- [Settings](#settings)
- [Translations](#translations)
- [Notes](#notes)
- [Changelog](#changelog)
- [Contact](#contact)


# Introduction

PanelBlaster is a free and open source [Gnome](https://www.gnome.org/) desktop extension that plays your favorite radio stations, music and podcast streams in the background, right from the top bar.

PanelBlaster is a fork of [Radio Kayra](https://github.com/ayhanavci/radiokayra) by [Ayhan Avcı](https://github.com/ayhanavci). Many thanks to the original author and contributors for their work!

It uses [yt-dlp](https://github.com/yt-dlp/yt-dlp) to resolve urls and thumbnails, and [GStreamer](https://gstreamer.freedesktop.org/) for audio playback and recording.

<img src="./.readme/panelblaster.png" alt="The PanelBlaster menu" width="40%" height="40%">

# Requirements
1. [Gnome](https://gnome.org/) 46, 47, 48, 49, 50 or 51
2. [GStreamer](https://gstreamer.freedesktop.org/download/#linux). For [recording songs](#recording-songs) also the Vorbis / Ogg plugins and `splitmuxsink` (gst-plugins-base and gst-plugins-good).
3. [yt-dlp](https://github.com/yt-dlp/yt-dlp/wiki/Installation), for Youtube and other websites, the Youtube search and video downloads. Direct radio streams play without it.
   * Install it with `pipx install yt-dlp` (keep it current with `pipx upgrade yt-dlp`) or as the [official binary](https://github.com/yt-dlp/yt-dlp/wiki/Installation) (update with `yt-dlp -U`). The packages of many distributions are too old: Youtube changes often, and an old yt-dlp fails with errors like "Precondition check failed".
   * For Youtube, current yt-dlp versions also need a JavaScript runtime, by default [deno](https://deno.com/). Without it some formats are missing. See [yt-dlp EJS](https://github.com/yt-dlp/yt-dlp/wiki/EJS).

# Installation

From [extensions.gnome.org](https://extensions.gnome.org/extension/11059/panelblaster), or from source with [Task](https://taskfile.dev/):

```
task install   # builds dist/panelblaster@dasjott.de.shell-extension.zip and installs it
```

Log out and in again, then enable the extension with `gnome-extensions enable panelblaster@dasjott.de` or the Extensions app. `task pack` only builds the zip in `dist/`, `task lint` checks it with [shexli](https://pypi.org/project/shexli/), the linter of the extensions website.

# The Menu

## Panel Icon
* Left click opens the menu.
* Middle click toggles play / stop.
* Right click opens the preferences (when "Right Click Opens Settings" is on, which is the default).
* Hovering over the icon shows the station, artist and song (can be turned off).

<img src="./.readme/tooltip.png" alt="Tooltip on the panel icon" width="40%" height="40%">

## Now Playing
The card at the top shows the logo of the current station, its name and the song that is playing, if the station sends it. Videos show their duration, live streams a live icon. The card takes on a color from the station logo.

Below are the controls: previous station, play / stop, next station, download and settings, and the volume slider with its mute button.

Hovering over the logo or the song shows the full song title. Clicking it copies artist and title to the clipboard, e.g. to paste them into the Youtube search (turn on "Copy Song on Click" in the settings).

## Station List
Your stations with their logos, in your own order. A click plays a station. The current station has a faint background in your accent color and a check mark. While it plays, a small animated equalizer replaces the check mark (only the check mark if animations are turned off in Gnome).

The list scrolls when it has more stations than "Max Panel Height" in the settings.

## Recording Songs
With "Record Songs" turned on in the settings, PanelBlaster records the songs of the running station and keeps the last complete ones (5 by default, up to 30, see "Max Recorded Songs"). The download button lists them; a click saves one to your Music folder (`~/Music/PanelBlaster`) as Ogg Vorbis. Hovering over a song shows its full name.

* A song counts as complete when the station announced its start and end. The song that is already running when you start listening is never complete and is skipped. Snippets shorter than 20 seconds (jingles, ads) are dropped.
* The recordings are kept in `~/.cache/panelblaster/recordings` until they drop out of the kept ones.
* For Youtube videos the download button saves the audio of the video with yt-dlp instead. Youtube live streams can't be downloaded.

# Managing Stations

Open the preferences from the settings button in the menu, or by right clicking the panel icon. The "Stations" page lists your stations and channels.

<img src="./.readme/channel_management.png" alt="Stations page" width="100%" height="100%">

* **Sort:** drag a station by its handle on the left and drop it at the gap that opens. With the keyboard: Alt + Up / Down.
* **Edit / delete:** the two buttons at the end of each row.
* The station that plays has the animated equalizer, the selected one a check mark.

The + button above the list adds a station or channel by hand:

<img src="./.readme/add_edit_channel.png" alt="Add a station by hand" width="100%" height="100%">

* For a direct stream url (most radio stations), uncheck "Use yt-dlp", enter a name and click "Add".
* For a url that needs resolving (e.g. Youtube, Rumble, Twitter/X) and is [supported by yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md), leave "Use yt-dlp" checked. Enter a name, or click "Fetch from url" to let yt-dlp fetch the official title (recommended). You can edit it afterwards.

Name and logo are fetched automatically.

# Station Search

Both search pages work the same way. The search starts shortly after you stop typing, or with Enter or the search button, and shows up to 30 results. The results scroll in their own list below the search field.

* The + button adds a result to your stations, with name, url and logo. Results that are already in your stations are marked.
* Hovering over a result shows its url; a click copies it.

## Radio
Searches [radio-browser.info](https://www.radio-browser.info/), a database of over 50,000 stations. Each result shows the country, codec, bitrate and genre tags. If a server does not respond, another one is tried automatically.

<img src="./.readme/radio_search.png" alt="Radio search" width="100%" height="100%">

## Youtube
Searches Youtube with yt-dlp. Each result shows the thumbnail, the duration (or live) and the number of views.

<img src="./.readme/youtube_search.png" alt="Youtube search" width="100%" height="100%">

# Gnome Search
Your stations also show up in the Gnome shell search (Super key, then type). Clicking a result plays it. Can be turned off in the settings.

<img src="./.readme/gnome_search.png" alt="Gnome search" width="100%" height="100%">

# Settings

<img src="./.readme/settings.png" alt="Settings page" width="100%" height="100%">

General:
* **Show Hover Tooltip:** station, artist and song when hovering over the panel icon.
* **Right Click Opens Settings:** right-clicking the panel icon opens the preferences.
* **Copy Song on Click:** clicking the now playing area copies artist and title.
* **Record Songs:** see [Recording Songs](#recording-songs). Off by default; uses some CPU and a little disk space.
* **Max Recorded Songs:** how many finished songs are kept (1 to 30); older ones are deleted.
* **Max Panel Height:** how many stations the menu shows before the list scrolls.

Desktop Integration:
* **GNOME Search Support:** your stations in the GNOME shell search.
* **Notify on New Track:** a notification with title, artist, station and logo whenever the station announces a new song. Off by default.

# Translations

PanelBlaster is available in English, German, French and Turkish. More languages can be added without programming knowledge:

* Open `po/panelblaster@dasjott.de.pot` with a program such as [Poedit](https://poedit.net/download) and save the translation as `po/<language>.po`.
* `task pack` compiles all translations into the zip. See the [GJS Guide](https://gjs.guide/extensions/development/translations.html) for details.

Pull requests with new or improved translations are welcome.

# Notes
* If you only use direct radio streams, the extension works without yt-dlp, but Youtube, the Youtube search and video downloads are not available.
* The extension stops all activity on screen lock.
* Missing logos are fetched in the background: for the default stations right at the first start, otherwise when the menu opens or a station is played: for radio stations from [radio-browser.info](https://www.radio-browser.info/) (by the stream url), for Youtube videos their thumbnail. If none is found, a placeholder icon is shown.
* Logos and the station list (`channels.json`) are saved in `~/.config/panelblaster` and are kept on updates. Each station looks like this:

```
{
    "id": "3c136fd7-a94c-45be-be3f-4f683b4d5781",
    "name": "Rammstein - Sonne (Official Video)",
    "order": 8,
    "useYtdlp": true,
    "uri": "https://www.youtube.com/watch?v=StZcUAPRRac"
}
```
* Where things are in the code:
    1. Icon names, sizes and other constants: `constants.js`
    2. yt-dlp commands: `ytdlphandler.js`
    3. The parts of the menu: `popXXX.js` and `channelbox.js`
    4. GStreamer playback: `panelblaster.js`, recording: `recorder.js`
    5. Search: `prefssearchradio.js`, `prefssearchyoutube.js`; Gnome search: `searchProvider.js`
    6. Shared parts of the preferences pages: `prefsui.js`
* Code checked with [eslint](https://eslint.org/) and [shexli](https://pypi.org/project/shexli/).

# Changelog

## v4
* New menu design: a now playing card with the station logo, a color taken from the logo, round controls, and the station list as a rounded box with logos.
* The current station is highlighted in the accent color; an animated equalizer shows the one that plays.
* Records the songs of the running station and saves them as Ogg Vorbis files; how many are kept is a setting. For Youtube videos the download button saves the audio.
* Stations page: logos, sorting by drag and drop, playing / selected markers.
* Search pages: fixed search field with a scrolling result list, logos and thumbnails, more details per result, click to copy the url, marks results that are already in your stations. The search starts while you type.
* Optional notification for every new track.
* Radio search: most voted stations first, broken stations hidden.
* Youtube search: much faster, and only videos (no channels or playlists).
* French translation; German and Turkish updated.
* Round panel button, whatever the panel height.

## v3
* Renamed to PanelBlaster, continued as a fork of Radio Kayra.
* New panel icons.
* More robust: the station list is no longer overwritten when it could not be loaded, and the first station is used when the last played one is gone.

## v2.2
* Added support for Gnome 49, 50 and 51.
* Radio search is now fully asynchronous, so the interface no longer freezes while results load, and it automatically retries other servers on failure ([issue](https://github.com/ayhanavci/radiokayra/issues/7)).
* The currently playing artist + song is now copied to the clipboard by clicking the "now playing" area of the dropdown, instead of right clicking the icon. Enable "Copy Song on Click" from settings.
* Right clicking the radio icon now opens the Settings window when "Right click - Settings" is enabled, and no longer also opens the dropdown.
* Fixed an error on resume from hibernate/suspend that could leave the extension in a broken state ([issue](https://github.com/ayhanavci/radiokayra/issues/12)).
* Clearer wording throughout the preferences to distinguish radio stations and (Youtube) channels.

## v2.1
* Fixed an [issue](https://github.com/ayhanavci/radiokayra/issues/5) in which some radio stations were not playing.
* Fixed a minor [issue](https://github.com/ayhanavci/radiokayra/issues/6) in which station page scroll bar was jumping to top when a station was moved up or down.
* Gnome 48 added to metadata

## v2.0
* Back & Forward buttons to navigate through stations.
* Radio & Youtube search returns up to 30 results.
* Settings page. Change scroll area height, right click behaviour.
* Can copy the currently playing artist+song into clipboard with a right click (enable from settings).
* Displays Artist / Song / Station info tooltip when you hover over the radio icon (can be disabled).
* Checked for Gnome 48 (St Widgets Orientation update).

## v1.0
* Gnome tray icon. Play/Stop button. Volume slider.
* Channel list in a scroll view. Plays with one click.
* Auto downloads Radio/Video name and thumbnail.
* Integrated into Gnome shell search.
* Left mouse click on the radio icon opens the menu, mid click toggles between play / stop, right click opens channel editor.
* Add/Delete/Edit channels in preferences, and move them up and down.
* Saves last played channel and volume level for each session.
* Displays currently playing song in a radio (if provided).
* Built-in Youtube search using [yt-dlp](https://github.com/yt-dlp/yt-dlp/), and Radio search using [radio-browser.info](https://www.radio-browser.info/).
* Supports all direct audio stream urls including local audio files, and the [streaming websites supported by yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md).
* Live channels have a live icon, others show their duration.
* English and Turkish translations.

# Contact
Bugs, ideas and questions: [GitHub issues](https://github.com/dasjott/radiokayra/issues).
