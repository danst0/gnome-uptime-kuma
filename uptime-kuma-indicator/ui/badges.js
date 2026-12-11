import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Rsvg from 'gi://Rsvg?version=2.0';

Gio._promisify(Gio.File.prototype, 'replace_contents_bytes_async', 'replace_contents_finish');

const RENDER_SCALE = 2;
export const BADGE_HEIGHT = 20;

function estimateTextWidth(text) {
    let width = 0;
    for (const ch of text) {
        if (ch === '.')
            width += 4;
        else if (ch === '%' || ch === '1')
            width += 5;
        else
            width += 7;
    }
    return width;
}

function badgeColor(percentage) {
    if (percentage >= 99)
        return '#66c20a';
    if (percentage >= 90)
        return '#dfb317';
    return '#e05d44';
}

export function formatPercentage(percentage) {
    return percentage >= 100 ? '100%' : `${percentage.toFixed(2)}%`;
}

function textElements(text, center, textWidth) {
    const attributes = `x="${center * 10}" transform="scale(.1)" textLength="${textWidth * 10}"`;
    return `<text ${attributes} y="150" fill="#010101" fill-opacity=".3">${text}</text>` +
        `<text ${attributes} y="140">${text}</text>`;
}

function buildBadgeSvg(percentage) {
    const label = '24h';
    const value = formatPercentage(percentage);
    const labelTextWidth = estimateTextWidth(label);
    const valueTextWidth = estimateTextWidth(value);
    const labelWidth = labelTextWidth + 10;
    const valueWidth = valueTextWidth + 10;
    const width = labelWidth + valueWidth;

    // Rasterized at RENDER_SCALE so the PNG stays sharp on HiDPI and when St scales it.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * RENDER_SCALE}" ` +
        `height="${BADGE_HEIGHT * RENDER_SCALE}" viewBox="0 0 ${width} ${BADGE_HEIGHT}">` +
        '<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/>' +
        '<stop offset="1" stop-opacity=".1"/></linearGradient>' +
        `<clipPath id="r"><rect width="${width}" height="20" rx="3"/></clipPath>` +
        '<g clip-path="url(#r)">' +
        `<rect width="${labelWidth}" height="20" fill="#555"/>` +
        `<rect x="${labelWidth}" width="${valueWidth}" height="20" fill="${badgeColor(percentage)}"/>` +
        `<rect width="${width}" height="20" fill="url(#s)"/>` +
        '</g>' +
        '<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="110">' +
        textElements(label, labelWidth / 2, labelTextWidth) +
        textElements(value, labelWidth + valueWidth / 2, valueTextWidth) +
        '</g></svg>';

    return { svg, width };
}

function renderPng(svg) {
    const pixbuf = Rsvg.Handle.new_from_data(new TextEncoder().encode(svg)).get_pixbuf();
    const [, buffer] = pixbuf.save_to_bufferv('png', [], []);
    return new GLib.Bytes(buffer);
}

export class BadgeRenderer {
    constructor(directory) {
        this._directory = directory;
        this._badges = new Map();
        this._cancellable = new Gio.Cancellable();
        GLib.mkdir_with_parents(directory, 0o755);
    }

    destroy() {
        this._cancellable.cancel();
        this._badges.clear();
    }

    async render(percentage) {
        const key = percentage.toFixed(2);
        if (!this._badges.has(key))
            this._badges.set(key, await this._write(key, percentage));

        return this._badges.get(key);
    }

    async _write(key, percentage) {
        const { svg, width } = buildBadgeSvg(percentage);
        const path = GLib.build_filenamev([this._directory, `uptime-${key}@${RENDER_SCALE}x.png`]);
        await Gio.File.new_for_path(path).replace_contents_bytes_async(
            renderPng(svg), null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, this._cancellable);
        return { path, width };
    }
}
