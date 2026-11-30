import Gst from "gi://Gst";
import GLib from "gi://GLib";
import Gio from "gi://Gio";
import * as Constants from "./constants.js";

// Records the songs of the running station.
//
// The audio sink of the player is a bin: tee -> [queue -> volume -> sink] and
// tee -> [queue -> valve -> encoder -> splitmuxsink]. The recording branch is permanent, only the valve
// is opened or closed, because GJS must not run JS callbacks in GStreamer's streaming threads (pad probes
// crash it) and a branch can only be added / removed safely with probes.
//
// splitmuxsink writes the continuous stream as a series of ogg files. A song change (title tag, seen at
// the playback sink so it is in sync with the audio) calls split-now. The first file is the song that was
// already running when recording started, so it is incomplete and gets dropped, as do too short or too
// long files.

let sessionCounter = 0;

// The audio output. pulsesink (the usual way also under PipeWire) is created here, so the stream can be named
// "PanelBlaster" (instead of "gnome-shell") before it starts: autoaudiosink would create its sink later in a
// streaming thread, where no JavaScript can run. Falls back to autoaudiosink without a name.
function createOutputSink() {
  const pulse = Gst.ElementFactory.make("pulsesink", "outsink");
  if (pulse) {
    pulse.set_property("client-name", "PanelBlaster");
    pulse.set_property("stream-properties", Gst.Structure.new_from_string("props, application.name=PanelBlaster, media.role=music"));
    if (pulse.set_state(Gst.State.READY) !== Gst.StateChangeReturn.FAILURE) {
      pulse.set_state(Gst.State.NULL);
      return pulse;
    }
  }
  return Gst.ElementFactory.make("autoaudiosink", "outsink");
}

export class StreamRecorder {
  constructor() {
    this.available = true; // false once it turned out that a GStreamer plugin for recording is missing
    this.songs = []; // finished recordings, newest first: {artist, title, path, duration}
    this.onSongsChanged = () => {};
    this.minSeconds = Constants.RECORD_MIN_SECONDS;
    this.maxSongs = 5; // how many finished songs are kept (setting), see setMaxSongs()

    this._wanted = false;
    this._volume = 1;
    this._bin = null;
    this._gate = null;
    this._sms = null;
    this._session = 0;
    this._slots = []; // one entry per file splitmuxsink has open or is closing, oldest first
    this._slot = null; // the entry of the file that is being written
    this._curKey = null;
    this._timer = 0;

    this._dir = GLib.build_filenamev([GLib.get_user_cache_dir(), Constants.CONFIG_FOLDER_NAME, "recordings"]);
    GLib.mkdir_with_parents(this._dir, 0o755);
    this._prune(true);
  }

  // The element to hand to playbin's "audio-sink" (`sink` is only overridden by tests).
  // splitmuxsink reaches PAUSED only once data arrives; with a closed valve it would block preroll, so the
  // recording branch is built only while recording is on (see needsRebuild()).
  // The vorbis header buffers carry no timestamps; splitmuxsink before GStreamer 1.26 fails on them
  // ("Queued GOP time is negative"). oggmux takes the headers from the caps, so they can be dropped.
  createSinkBin(sink = null) {
    const playback = "tee name=tee ! queue name=playq max-size-buffers=0 max-size-bytes=0 max-size-time=200000000 ! volume name=vol";
    const record = "tee. ! queue name=recq ! valve name=gate drop=true ! audioconvert ! audioresample ! vorbisenc quality=0.5 ! identity name=enc drop-buffer-flags=header";
    this._bin = null;
    this._sms = null;
    this._gate = null;
    if (this._wanted && this.available) {
      try {
        this._bin = this._parse(`${playback} ${record}`);
        // splitmuxsink can't be linked by gst_parse (several request pad templates), so request its pad here.
        const sms = Gst.ElementFactory.make("splitmuxsink", "sms");
        if (!sms) throw new Error("splitmuxsink missing");
        // The muxer as an element: without async-finalize, "muxer-factory" is ignored and mp4mux (no Vorbis) used.
        const muxer = Gst.ElementFactory.make("oggmux", null);
        if (!muxer) throw new Error("oggmux missing");
        sms.set_property("muxer", muxer);
        this._bin.add(sms);
        const pad = sms.request_pad_simple("audio_%u");
        if (this._bin.get_by_name("enc").get_static_pad("src").link(pad) !== Gst.PadLinkReturn.OK)
          throw new Error("cannot link encoder to splitmuxsink");
        this._sms = sms;
        this._gate = this._bin.get_by_name("gate");
      } catch (error) {
        console.warn(`${Constants.LOG_PREFIX_RADIO_PLAYER} recording is not available:[${error}]`);
        this._bin = null;
        this._sms = null;
        this.available = false;
      }
    }
    this._bin ??= this._parse(playback);
    this._outsink = sink ? Gst.ElementFactory.make(sink, "outsink") : createOutputSink();
    this._bin.add(this._outsink);
    this._vol = this._bin.get_by_name("vol");
    this._vol.link(this._outsink);
    this._vol.set_property("volume", this._volume);
    this._slots = [];
    this._slot = null;
    this._curKey = null;
    return this._bin;
  }

  // Bin whose sink pad is the tee's.
  _parse(description) {
    const bin = Gst.parse_bin_from_description(description, false);
    bin.add_pad(Gst.GhostPad.new("sink", bin.get_by_name("tee").get_static_pad("sink")));
    return bin;
  }

  // True when the sink bin has a recording branch although recording is off, or the other way round.
  needsRebuild() {
    return this._bin !== null && (this._wanted && this.available) !== (this._sms !== null);
  }

  setVolume(value) {
    this._volume = value;
    this._vol?.set_property("volume", value);
  }

  // The user's setting.
  setEnabled(enabled) {
    this._wanted = enabled;
    this._applyGate();
    if (!enabled) this.clearSongs();
  }

  // Call right before the pipeline goes to PLAYING: every play starts a fresh set of files.
  beginSession() {
    this._stopTimer();
    this._session = ++sessionCounter;
    this._slots = [];
    this._slot = null;
    this._curKey = null;
    this._prune(false);
    this._sms?.set_property("location", GLib.build_filenamev([this._dir, `s${this._session}-%05d.ogg`]));
    this._gateOpen = false;
    this._applyGate();
  }

  // Call after the pipeline went to NULL. Whatever is half-written is not a song.
  endSession() {
    this._stopTimer();
    this._gateOpen = false;
    this._session = 0;
    this._slots = [];
    this._slot = null;
    this._curKey = null;
    this._prune(false);
  }

  _applyGate() {
    if (!this._gate || this._session === 0) return;
    const open = this._wanted;
    if (open === this._gateOpen) return;
    this._gateOpen = open;
    this._curKey = null; // the next title is the one that is already running: not a full song
    if (open) {
      // A file may still be open from before the gate closed; that one stays incomplete.
      if (!this._slot) this._newSlot(false, "", "");
      else this._slot.keep = false;
      this._gate.set_property("drop", false);
      this._startTimer();
    } else {
      this._gate.set_property("drop", true);
      if (this._slot) this._slot.keep = false;
      this._stopTimer();
    }
  }

  _newSlot(keep, artist, title) {
    this._slot = { keep, artist, title, startedAt: GLib.get_monotonic_time(), endedAt: 0 };
    this._slots.push(this._slot);
  }

  // Called for every message on the player's bus.
  handleBusMessage(message) {
    if (!this._sms || this._session === 0) return;
    if (message.type === Gst.MessageType.TAG) {
      // Only tags posted by the playback sink: they arrive in sync with the audio that reaches the sink.
      const src = message.src;
      if (!src || !this._outsink || !(src === this._outsink || src.has_as_ancestor(this._outsink))) return;
      const tags = message.parse_tag();
      const [, artist] = tags.get_string("artist");
      const [, title] = tags.get_string("title");
      this._onSinkTag(artist ?? "", title ?? "");
    } else if (message.type === Gst.MessageType.ELEMENT) {
      const structure = message.get_structure();
      if (structure?.get_name() === "splitmuxsink-fragment-closed")
        this._onFragmentClosed(structure.get_string("location"));
    }
  }

  _onSinkTag(artist, title) {
    if (!this._gateOpen || !this._slot) return;
    const key = `${artist}\u0000${title}`;
    if (key === "\u0000" || (artist === "" && title === "")) return; // no song info in this tag
    if (key === this._curKey) return;
    const first = this._curKey === null;
    this._curKey = key;
    if (first) return; // song already running
    const now = GLib.get_monotonic_time();
    this._slot.endedAt = now;
    this._sms.emit("split-now");
    this._newSlot(true, artist, title);
  }

  _onFragmentClosed(location) {
    if (!location) return;
    if (!location.includes(`/s${this._session}-`)) { this._delete(location); return; }
    const slot = this._slots.shift();
    const duration = slot?.endedAt ? (slot.endedAt - slot.startedAt) / 1000000 : 0;
    if (!slot || !slot.keep || duration < this.minSeconds) {
      this._delete(location);
      return;
    }
    this.songs.unshift({ artist: slot.artist, title: slot.title, path: location, duration });
    this._trimSongs();
    this.onSongsChanged();
  }

  _startTimer() {
    this._stopTimer();
    this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
      if (this._slot && (GLib.get_monotonic_time() - this._slot.startedAt) / 1000000 > Constants.RECORD_MAX_SECONDS) {
        // No title change for ages: not a song. Start over, so the file does not grow forever.
        this._slot.endedAt = GLib.get_monotonic_time();
        this._slot.keep = false;
        this._sms.emit("split-now");
        this._newSlot(false, "", "");
        this._curKey = null;
      }
      return GLib.SOURCE_CONTINUE;
    });
  }
  _stopTimer() {
    if (this._timer) {
      GLib.source_remove(this._timer);
      this._timer = 0;
    }
  }

  // The user's setting. Lowering it deletes the oldest recordings right away.
  setMaxSongs(count) {
    this.maxSongs = Math.max(1, count);
    if (this._trimSongs()) this.onSongsChanged();
  }
  // Deletes the oldest songs beyond maxSongs; true if any were deleted.
  _trimSongs() {
    let trimmed = false;
    while (this.songs.length > this.maxSongs) {
      this._delete(this.songs.pop().path);
      trimmed = true;
    }
    return trimmed;
  }

  clearSongs() {
    for (const song of this.songs) this._delete(song.path);
    this.songs = [];
    this.onSongsChanged();
  }

  // Copies a recorded song to targetDir and returns the new path.
  saveSong(song, targetDir) {
    GLib.mkdir_with_parents(targetDir, 0o755);
    const base = (song.artist ? `${song.artist} - ${song.title}` : song.title)
      .replace(/[\/\\\u0000-\u001f]/g, "_").replace(/^\.+/, "").trim().slice(0, 120) || "song";
    const source = Gio.File.new_for_path(song.path);
    for (let i = 1; ; i++) {
      const name = i === 1 ? `${base}.ogg` : `${base} (${i}).ogg`;
      const target = Gio.File.new_for_path(GLib.build_filenamev([targetDir, name]));
      try {
        source.copy(target, Gio.FileCopyFlags.NONE, null, null);
        return target.get_path();
      } catch (error) {
        if (!error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS) || i > 99) throw error;
      }
    }
  }

  _delete(path) {
    try { Gio.File.new_for_path(path).delete(null); } catch (_e) { /* already gone */ }
  }

  // Removes files nobody refers to. all=true: everything (startup / shutdown).
  _prune(all) {
    const keep = new Set(all ? [] : this.songs.map((s) => s.path));
    try {
      const enumerator = Gio.File.new_for_path(this._dir).enumerate_children("standard::name", Gio.FileQueryInfoFlags.NONE, null);
      let info;
      while ((info = enumerator.next_file(null)) !== null) {
        const path = GLib.build_filenamev([this._dir, info.get_name()]);
        if (!keep.has(path)) this._delete(path);
      }
    } catch (_e) { /* directory missing */ }
  }

  destroy() {
    this._stopTimer();
    this.songs = [];
    this.onSongsChanged = () => {};
    this._bin = null;
    this._sms = null;
    this._gate = null;
    this._vol = null;
    this._outsink = null;
    this._prune(true);
  }
}
