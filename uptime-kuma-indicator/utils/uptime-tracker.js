import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const WINDOW_SECONDS = 24 * 60 * 60;
const MIN_SAMPLE_INTERVAL_SECONDS = 60;
const MIN_SAMPLES = 2;
const FLUSH_INTERVAL_SECONDS = 300;

function nowSeconds() {
    return Math.floor(GLib.get_real_time() / 1_000_000);
}

export class UptimeTracker {
    constructor(filePath) {
        this._filePath = filePath;
        this._samples = new Map();
        this._dirty = false;
        this._lastFlush = 0;
        this._loaded = false;
        this._writing = false;
        this._writePending = false;
        this._destroyed = false;
        this._loadCancellable = new Gio.Cancellable();
        this._load();
    }

    destroy() {
        this._destroyed = true;
        this._loadCancellable.cancel();
        // Final write runs asynchronously; it never touches tracker state
        // after destroy beyond the plain JS fields it captured.
        this._flush(true);
    }

    record(monitors) {
        if (!Array.isArray(monitors) || monitors.length === 0)
            return;

        const now = nowSeconds();
        const cutoff = now - WINDOW_SECONDS;

        for (const monitor of monitors) {
            if (!monitor || monitor.id === undefined || monitor.id === null)
                continue;

            const id = String(monitor.id);
            let samples = this._samples.get(id);
            if (!samples) {
                samples = [];
                this._samples.set(id, samples);
            }

            const flag = monitor.status === 'up' ? 1 : 0;
            const last = samples.length > 0 ? samples[samples.length - 1] : null;
            if (last && now - last[0] < MIN_SAMPLE_INTERVAL_SECONDS) {
                if (last[1] !== flag) {
                    last[1] = flag;
                    this._dirty = true;
                }
            } else {
                samples.push([now, flag]);
                this._dirty = true;
            }

            while (samples.length > 0 && samples[0][0] < cutoff)
                samples.shift();
        }

        this._flush(false);
    }

    uptimePercent(id) {
        const samples = this._samples.get(String(id));
        if (!samples || samples.length < MIN_SAMPLES)
            return null;

        let up = 0;
        for (const sample of samples) {
            if (sample[1])
                up++;
        }

        return (up / samples.length) * 100;
    }

    sampleCount(id) {
        const samples = this._samples.get(String(id));
        return samples ? samples.length : 0;
    }

    _load() {
        if (!this._filePath) {
            this._loaded = true;
            return;
        }

        const file = Gio.File.new_for_path(this._filePath);
        file.load_contents_async(this._loadCancellable, (source, result) => {
            let contents = null;
            try {
                [, contents] = source.load_contents_finish(result);
            } catch (error) {
                if (error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    return;
            }

            if (this._destroyed)
                return;

            if (contents)
                this._mergeLoaded(contents);

            this._loaded = true;
            this._flush(false);
        });
    }

    _mergeLoaded(contents) {
        let data;
        try {
            data = JSON.parse(new TextDecoder().decode(contents));
        } catch (error) {
            return;
        }

        const cutoff = nowSeconds() - WINDOW_SECONDS;
        for (const [id, samples] of Object.entries(data?.samples ?? {})) {
            if (!Array.isArray(samples))
                continue;

            const filtered = samples.filter(sample =>
                Array.isArray(sample) && Number.isFinite(sample[0]) && sample[0] >= cutoff);
            if (filtered.length === 0)
                continue;

            // Samples recorded while the file was loading are newer than
            // anything on disk, so keep them after the persisted history.
            const live = this._samples.get(id) ?? [];
            const firstLive = live.length > 0 ? live[0][0] : Infinity;
            const merged = filtered.filter(sample => sample[0] < firstLive).concat(live);
            this._samples.set(id, merged);
        }
    }

    _flush(force) {
        if (!this._dirty || !this._filePath || !this._loaded)
            return;

        const now = nowSeconds();
        if (!force && now - this._lastFlush < FLUSH_INTERVAL_SECONDS)
            return;

        if (this._writing) {
            this._writePending = true;
            return;
        }

        this._dirty = false;
        this._lastFlush = now;
        this._write();
    }

    _write() {
        const samples = {};
        for (const [id, list] of this._samples.entries())
            samples[id] = list;

        let bytes;
        try {
            const dir = GLib.path_get_dirname(this._filePath);
            GLib.mkdir_with_parents(dir, 0o755);
            bytes = new GLib.Bytes(new TextEncoder().encode(JSON.stringify({ samples })));
        } catch (error) {
            return;
        }

        this._writing = true;
        const file = Gio.File.new_for_path(this._filePath);
        file.replace_contents_bytes_async(bytes, null, false,
            Gio.FileCreateFlags.REPLACE_DESTINATION, null, (source, result) => {
                try {
                    source.replace_contents_finish(result);
                } catch (error) {
                    // Persisting history is best-effort.
                }

                this._writing = false;
                if (this._writePending) {
                    this._writePending = false;
                    this._write();
                }
            });
    }
}
