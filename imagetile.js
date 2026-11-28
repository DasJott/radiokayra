import GLib from "gi://GLib";
import GdkPixbuf from "gi://GdkPixbuf";
import St from "gi://St";
import Clutter from "gi://Clutter";

import * as Constants from "./constants.js";

// Width and height of an image file, or null if it does not exist or is no readable image.
export function getImageSize(path) {
    if (!path) return null;
    try {
        const [format, width, height] = GdkPixbuf.Pixbuf.get_file_info(path);
        if (!format || width <= 0 || height <= 0) return null;
        return { width, height };
    } catch (_e) {
        return null;
    }
}

// Shows an image in a St.Bin. An St.Icon cannot be clipped to rounded corners, a CSS background image can:
// the border-radius of the bin's style class applies to it. Without an image, a symbolic fallback icon is shown.
// Returns true if the image is shown.
export function setTileImage(bin, path, fallbackIconName, fallbackIconSize) {
    const size = getImageSize(path);
    if (size) {
        const ratio = size.width / size.height;
        const fit = ratio >= Constants.IMAGE_COVER_RATIO_MIN && ratio <= Constants.IMAGE_COVER_RATIO_MAX ? "cover" : "contain";
        bin.set_child(null);
        bin.style = `background-image: url("${GLib.filename_to_uri(path, null)}"); background-size: ${fit};`;
        return true;
    }
    bin.style = null;
    if (!(bin.child instanceof St.Icon)) {
        bin.set_child(new St.Icon({
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
            y_expand: true,
        }));
    }
    bin.child.icon_name = fallbackIconName;
    bin.child.icon_size = fallbackIconSize;
    return false;
}

// The dominant, reasonably colorful color of an image as [r, g, b], or null if there is none
// (grey, black or white logos). Transparent, very dark, very light and greyish pixels are ignored.
export function getTintColor(path) {
    let pixbuf;
    try {
        pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 24, 24, true);
    } catch (_e) {
        return null;
    }
    const width = pixbuf.get_width();
    const height = pixbuf.get_height();
    const channels = pixbuf.get_n_channels();
    const rowstride = pixbuf.get_rowstride();
    const hasAlpha = pixbuf.get_has_alpha();
    const pixels = pixbuf.get_pixels();

    // Coarse color buckets (3 bits per channel), weighted by saturation.
    const buckets = new Map();
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * rowstride + x * channels;
            if (hasAlpha && pixels[i + 3] < 128) continue;
            const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
            const max = Math.max(r, g, b), min = Math.min(r, g, b);
            const lightness = (max + min) / 510;
            if (lightness < 0.12 || lightness > 0.92) continue;
            const saturation = max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255));
            if (saturation < 0.25) continue;
            const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
            const bucket = buckets.get(key) ?? { count: 0, weight: 0, r: 0, g: 0, b: 0 };
            bucket.count++;
            bucket.weight += saturation;
            bucket.r += r * saturation;
            bucket.g += g * saturation;
            bucket.b += b * saturation;
            buckets.set(key, bucket);
        }
    }

    let best = null;
    for (const bucket of buckets.values())
        if (best === null || bucket.weight > best.weight) best = bucket;
    // A few colored pixels (e.g. a small accent in a grey logo) are not enough.
    if (best === null || best.count < width * height * 0.04) return null;
    return [best.r, best.g, best.b].map((c) => Math.round(c / best.weight));
}
