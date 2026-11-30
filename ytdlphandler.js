import GLib from "gi://GLib";
import Gio from "gi://Gio";
import * as Constants from "./constants.js";

// Messages yt-dlp prints when YouTube changed something that an older yt-dlp can't handle yet.
const OUTDATED_HINTS = /Precondition check failed|HTTP Error 400|nsig extraction failed|Unable to extract|Requested format is not available/i;

// yt-dlp's ERROR lines (without the warnings and retries before them), or else its last line.
export function describeError(output) {
  const text = String(output ?? "");
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  const errors = lines.filter((line) => line.startsWith("ERROR:")).map((line) => line.replace(/^ERROR:\s*/, ""));
  let message = errors.length > 0 ? errors.join(" ") : (lines.at(-1) ?? "").replace(/^(WARNING|Error):\s*/, "");
  if (message.length > 200) message = message.slice(0, 199) + "…";
  return { message, outdated: OUTDATED_HINTS.test(text) };
}

// cancellable: when cancelled, neither callback is called.
export async function getShortChannelJson(channelBox, clientObject, cancellable) {
  try {
    //yt-dlp -x -O "{\"url\":\"%(urls)s\", \"thumbnail\":\"%(thumbnail)s\", \"is_live\":\"%(is_live)s\"}" https://www.youtube.com/watch?v=yZzBmNEZ1zw
    const proc = Gio.Subprocess.new(
      ["yt-dlp", "-x", "-O", "{\"url\":\"%(urls)s\", \"thumbnail\":\"%(thumbnail)s\", \"is_live\":\"%(is_live)s\", \"duration\":\"%(duration_string)s\"}", channelBox._channelInfo.uri],
      Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    );
    const [stdout, stderr] = await proc.communicate_utf8_async(null, cancellable);

    if (proc.get_successful()) {
      let jsonData = JSON.parse(stdout);
      clientObject.onShortChannelJsonSuccess(channelBox, jsonData);
    } else throw new Error(stderr);

    return stdout;
  } catch (error) {
    if (cancellable.is_cancelled()) return "";
    console.warn(`${Constants.LOG_PREFIX_YOUTUBE_HANDLER} ${Constants.LOG_ERROR_GET_SHORTJSON}:[${error}]`);
    clientObject.onShortChannelJsonError(channelBox, error);
    return "";
  }
}

export async function getFullChannelJson(id, uri, clientObject) {
  try {
    //yt-dlp --dump-single-json --flat-playlist URI
    const proc = Gio.Subprocess.new(
      ["yt-dlp", "--dump-single-json", "--flat-playlist", uri],
      Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    );

    const [stdout, stderr] = await proc.communicate_utf8_async(null, null);

    if (proc.get_successful()) {
      let channelData = JSON.parse(stdout);

      clientObject.onFullChannelJsonReceived(id, channelData, null);
    } else throw new Error(stderr);

    return stdout;
  } catch (error) {
    clientObject.onFullChannelJsonReceived(id, null, error);
    return null;
  }
}

//Gio.Subprocess read each line
export async function searchYoutube(searchString, clientObject) {
  try {
    const proc = Gio.Subprocess.new(
      [
        "yt-dlp",
        // A few more than shown: channels and playlists in the list are skipped.
        "ytsearch" + (Constants.MAX_YOUTUBE_SEARCH_RESULTS + 5) + ":" + searchString,
        // List only (much faster): entries have view_count instead of like_count and no single thumbnail field.
        "--flat-playlist",
        "-O",
        // %(x|"NA")j emits escaped JSON strings with a fallback; numbers fall back to 0 to stay valid JSON.
        "{\"ie_key\":%(ie_key|\"NA\")j, \"channel\":%(channel|\"NA\")j, \"url\":%(url|\"NA\")j, \"title\":%(title|\"NA\")j, " +
        "\"thumbnail\":%(thumbnails.0.url|\"\")j, \"live_status\":%(live_status|\"NA\")j, \"duration\":%(duration_string|\"NA\")j, " +
        "\"view_count\":%(view_count|0)d}",
        "--skip-download"
      ],
      Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    );
    clientObject.proc = proc;

    const stdoutStream = new Gio.DataInputStream({ base_stream: proc.get_stdout_pipe(), close_base_stream: true });
    readOutput(searchString, stdoutStream, clientObject, 1, proc);

  } catch (error) {
    console.warn(`${Constants.LOG_PREFIX_YOUTUBE_HANDLER} ${Constants.LOG_ERROR_SEARCH_YOUTUBE}:[${error}]`);
    clientObject.callBackSearchFinished();
  }
}

// Reads one result per line; skipped lines (callBackSearchResultLine returns false) don't count towards the maximum.
function readOutput(searchString, stdoutStream, clientObject, count, proc) {
  stdoutStream.read_line_async(GLib.PRIORITY_LOW, null, (stream, result) => {
    try {
      const [line] = stream.read_line_finish_utf8(result);
      // A newer search replaced this one: drop its output and never kill the new process.
      if (clientObject.proc !== proc) return;
      if (line !== null) {
        const shown = clientObject.callBackSearchResultLine(searchString, line);
        if (shown && count >= Constants.MAX_YOUTUBE_SEARCH_RESULTS) {
            proc.force_exit();
            clientObject.callBackSearchFinished();
            return;
        }
        readOutput(searchString, stdoutStream, clientObject, shown ? count + 1 : count, proc);
      } else {
        clientObject.callBackSearchFinished();
      }
    } catch (error) {
      console.warn(`${Constants.LOG_PREFIX_YOUTUBE_HANDLER} ${Constants.LOG_ERROR_READ_OUTPUT}:[${error}]`);
      if (clientObject.proc === proc) clientObject.callBackSearchFinished();
    }
  });
}

// Downloads the audio of one video (yt-dlp). Resolves to the final file path, or null when yt-dlp printed
// none. Throws on yt-dlp errors; cancelling `cancellable` stops yt-dlp.
export async function downloadAudio(url, targetDir, cancellable) {
  const hasFfmpeg = GLib.find_program_in_path("ffmpeg") !== null;
  // Without ffmpeg yt-dlp cannot convert, so keep the original audio stream (m4a if possible).
  const format = hasFfmpeg
    ? ["-x", "--audio-format", "mp3", "--audio-quality", "0", "--embed-metadata"]
    : ["-f", "bestaudio[ext=m4a]/bestaudio"];
  const args = [
    "yt-dlp", "--no-playlist", "--no-overwrites", "--no-simulate",
    "--print", "after_move:filepath",
    "-o", `${targetDir}/%(title)s.%(ext)s`,
    ...format,
    "--", url,
  ];

  const proc = Gio.Subprocess.new(args, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
  const cancelId = cancellable.connect(() => proc.force_exit());
  try {
    const [stdout, stderr] = await proc.communicate_utf8_async(null, cancellable);
    // The whole output: describeError() picks the relevant part.
    if (!proc.get_successful()) throw new Error(stderr.trim() || "yt-dlp failed");
    const path = stdout.trim().split("\n").pop();
    return path ? path : null;
  } finally {
    cancellable.disconnect(cancelId);
  }
}
