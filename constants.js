// Version shown on the About page of the preferences.
export const VERSION = "4";

export const VOLUME_LEVEL_MUTED = 0;
export const VOLUME_LEVEL_LOW = 0.3;
export const VOLUME_LEVEL_MEDIUM = 0.6;

export const MAX_TOOLTIP_WIDTH = 60;
export const MAX_SONG_TITLE = 80;

// Alpha at the top / bottom of the logo-colored card gradient.
export const CARD_TINT_ALPHA = 0.32;
export const CARD_TINT_END_ALPHA = 0.1;

// Images of about square shape (most logos) fill their tile, others are fit in (menu and preferences).
export const IMAGE_COVER_RATIO_MIN = 0.8;
export const IMAGE_COVER_RATIO_MAX = 1.25;

// Speed and phase of the three equalizer bars (menu and preferences).
export const EQ_SPEEDS = [5.1, 7.3, 6.2];
export const EQ_PHASES = [0, 1.7, 0.9];

export const DOWNLOAD_LIST_MAX_ROWS = 5; // songs shown in the download list before it scrolls
export const RECORD_MIN_SECONDS = 20; // shorter snippets (jingles, ads) are not songs
export const RECORD_MAX_SECONDS = 900; // longer than this: no title change came, so it is not a song

export const MAX_YOUTUBE_SEARCH_RESULTS = 30;
export const SEARCH_DELAY_MS = 1200; //Search starts this long after the user stopped typing
export const MAX_RADIO_SEARCH_RESULTS = 30;
export const MAX_RADIO_SEARCH_RETRIES = 3;

export const SETTINGS_FILE_NAME = "channels.json";
export const CONFIG_FOLDER_NAME = "panelblaster";
export const RADIO_SEARCH_SERVER_URL = 'all.api.radio-browser.info';
export const VOLUME_POWER = 2;

export const SCHEMA_CHANNELS_CHANGE_EVENT = "channelschangedevent";
export const SCHEMA_LAST_PLAYED = "lastplayed";
export const SCHEMA_PLAYING_CHANNEL = "playingchannel";
export const SCHEMA_VOLUME_LEVEL = "volumelevel";
export const SCHEMA_PANEL_HEIGHT = "maxpanelstations";
export const SCHEMA_SONG_TOOLTIP = "showsongtooltip";
export const SCHEMA_NOTIFY_NEW_TRACK = "notifynewtrack";
export const SCHEMA_RIGHTCLICK_SETTINGS = "rightclicksettings";
export const SCHEMA_RIGHTCLICK_COPYSONG = "rightclickcopysong";
export const SCHEMA_GNOME_SEARCH = "gnomesearch";
export const SCHEMA_RECORD_SONGS = "recordsongs";
export const SCHEMA_MAX_RECORDED_SONGS = "maxrecordedsongs";


export const ICON_RADIO_ON_PATH = "/images/on-symbolic.svg";
export const ICON_RADIO_OFF_PATH = "/images/off-symbolic.svg";
export const ICON_RADIO_ON_AIR_PATH = "/images/live-symbolic.svg";
export const ICON_CHANNEL_THUMB_PLACEHOLDER = "audio-x-generic-symbolic";
export const ICON_VOLUME_MUTED = "audio-volume-muted-symbolic";
export const ICON_VOLUME_LOW = "audio-volume-low-symbolic";
export const ICON_VOLUME_MEDIUM = "audio-volume-medium-symbolic";
export const ICON_VOLUME_HIGH = "audio-volume-high-symbolic";
export const ICON_BACKWARD = "media-skip-backward-symbolic";
export const ICON_PLAY = "media-playback-start-symbolic";
export const ICON_FORWARD = "media-skip-forward-symbolic";
export const ICON_STOP = "media-playback-stop-symbolic";
export const ICON_ADD_CHANNEL = "list-add-symbolic";
export const ICON_CHANNEL_ADDED = "object-select-symbolic";
export const ICON_DRAG_HANDLE = "list-drag-handle-symbolic";
export const ICON_RADIO_SEARCH_PAGE = "system-search-symbolic";
export const ICON_YOUTUBE_SEARCH_PAGE = "system-search-symbolic";
export const ICON_SETTINGS = "emblem-system-symbolic";
export const ICON_DOWNLOAD = "document-save-symbolic";
export const ICON_STATIONS_PAGE = "open-menu-symbolic";
export const ICON_DELETE_CHANNEL = "user-trash-symbolic";
export const ICON_EDIT_CHANNEL = "document-edit-symbolic";
export const ICON_WARNING = "dialog-warning-symbolic";
export const ICON_ABOUT = "help-about-symbolic";

export const LOG_PREFIX_CHANNELS = "Channels";
export const LOG_FAILED_TO_LOAD_JSON = "Failed to load channels.json.";
export const LOG_FAILED_TO_PARSE_JSON = "Failed to parse channels.json.";
export const LOG_FAILED_TO_UPDATE_JSON = "Failed to update channels.json.";
export const LOG_FAILED_TO_CREATE_JSON = "Failed to create json file.";
export const LOG_FAILED_TO_CREATE_CONFIG_FOLDER = "Failed to create config folder.";

export const LOG_PREFIX_EXTENSION = "Extension";
export const LOG_PLAYER_ERROR = "Player error.";
export const LOG_PROCESSED_URL_ERROR = "Processed url error.";


export const LOG_PREFIX_PREPS = "Prefs";
export const LOG_FAILED_TO_FIND_CHANNEL = "Failed to find channel."

export const LOG_PREFIX_RADIO_PLAYER = "Radio";
export const LOG_GST_PLUGIN_ERROR = "Gstreamer plugin missing.";

export const LOG_PREFIX_RADIO_SEARCH = "Radio search";
export const LOG_ERROR_ADD_SEARCH_ROW = "Add search row error.";
export const LOG_ERROR_LOAD_THUMBNAIL = "Load thumbnail error.";
export const LOG_ERROR_SAVE_THUMBNAIL = "Save thumbnail error.";
export const LOG_ERROR_JSON_EMPTY = "Json empty!";

export const LOG_PREFIX_YOUTUBE_SEARCH = "Youtube search";
export const LOG_ERROR_CREATE_SEARCH_RESULTS = "Create search results exception.";
export const LOG_ERROR_CALLBACK_RESULTS = "Create search results exception.";

export const LOG_PREFIX_YOUTUBE_HANDLER = "Youtube handler";
export const LOG_ERROR_GET_SHORTJSON = "Get short json error.";
export const LOG_ERROR_GET_FULL_JSON = "Get full json error.";
export const LOG_ERROR_SEARCH_YOUTUBE = "Search youtube error.";
export const LOG_PREFIX_UTILS = "Utils";
export const LOG_ERROR_GST_MESSAGE = "Gstreamer error.";
export const LOG_ERROR_READ_OUTPUT = "Read output error.";
