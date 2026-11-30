import GLib from "gi://GLib";
import Gio from "gi://Gio";
import Soup from "gi://Soup";

import * as Constants from "./constants.js";

// Fetches missing station logos in the background (never blocks the shell):
// - radio stations: the logo radio-browser.info knows for the stream url,
// - YouTube videos: the video's thumbnail, derived from its id (no yt-dlp needed).
// Logos of other yt-dlp sites still come with the first playback (yt-dlp knows them).

const RADIO_BROWSER_BYURL = `https://${Constants.RADIO_SEARCH_SERVER_URL}/json/stations/byurl`;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

let session = null;
function getSession() {
    session ??= new Soup.Session({ user_agent: "PanelBlaster", timeout: 15 });
    return session;
}

// Call when the extension is disabled: cancels running downloads.
export function destroy() {
    session?.abort();
    session = null;
}

// All requests take a Gio.Cancellable: a cancelled request resolves to null / false.
function getBytes(url, cancellable) {
    return new Promise((resolve) => {
        const message = Soup.Message.new("GET", url);
        if (!message) {
            resolve(null);
            return;
        }
        getSession().send_and_read_async(message, GLib.PRIORITY_LOW, cancellable, (s, result) => {
            try {
                const bytes = s.send_and_read_finish(result);
                if (message.get_status() !== Soup.Status.OK) { resolve(null); return; }
                const type = message.get_response_headers().get_content_type()[0] ?? "";
                resolve({ bytes, type });
            } catch (e) {
                resolve(null);
            }
        });
    });
}

// The thumbnail url of a YouTube video, or null for other urls.
export function youtubeThumbnail(uri) {
    const match = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/.exec(uri ?? "");
    return match ? `https://i.ytimg.com/vi/${match[1]}/hqdefault.jpg` : null;
}

// The logo radio-browser.info knows for a stream url, or null.
async function findStationLogo(streamUrl, cancellable) {
    const result = await getBytes(`${RADIO_BROWSER_BYURL}?url=${encodeURIComponent(streamUrl)}`, cancellable);
    if (!result) return null;
    try {
        const stations = JSON.parse(new TextDecoder().decode(result.bytes.get_data()));
        // Several entries for the same url: the most voted one with a logo.
        const withLogo = stations.filter((s) => typeof s.favicon === "string" && s.favicon.startsWith("http"));
        withLogo.sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0));
        return withLogo[0]?.favicon ?? null;
    } catch (e) {
        return null;
    }
}

// Downloads an image to path. Resolves to true on success.
export async function downloadImage(url, path, cancellable) {
    if (!url) return false;
    const result = await getBytes(url, cancellable);
    if (!result || !result.type.startsWith("image/")) return false;
    const size = result.bytes.get_size();
    if (size === 0 || size > MAX_IMAGE_BYTES) return false;
    return new Promise((resolve) => {
        Gio.File.new_for_path(path).replace_contents_bytes_async(result.bytes, null, false,
            Gio.FileCreateFlags.REPLACE_DESTINATION, cancellable, (file, res) => {
                try {
                    file.replace_contents_finish(res);
                    resolve(true);
                } catch (e) {
                    console.warn(`${Constants.LOG_PREFIX_UTILS} ${Constants.LOG_ERROR_SAVE_THUMBNAIL}: [${e}] [${path}]`);
                    resolve(false);
                }
            });
    });
}

// Finds and saves the logo of a station. Resolves to true when one was saved.
export async function fetchLogo(channelInfo, path, cancellable) {
    const url = channelInfo.getUseYtdlp()
        ? youtubeThumbnail(channelInfo.getUri())
        : await findStationLogo(channelInfo.getUri(), cancellable);
    return downloadImage(url, path, cancellable);
}
