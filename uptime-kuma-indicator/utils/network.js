import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup';

import { normalizeApi, normalizeMetrics, normalizeStatusPage } from './parsers.js';
import { _ } from './i18n.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

const TIMEOUT_SECONDS = 8;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 400;
const RETRY_BACKOFF = 1.6;
const USER_AGENT = 'UptimeKumaIndicator/1.0 (GNOME Shell Extension)';
const BADGE_PERCENTAGE_PATTERN = />\s*(\d+(?:[.,]\d+)?)\s*%/;
const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;

// Soup.Message.new() returns null for anything that is not an absolute URL,
// which otherwise surfaces as an opaque "message is null" TypeError.
function assertValidBaseUrl(baseUrl) {
    if (!baseUrl)
        throw new Error(_('Base URL is missing.'));

    if (!URL_SCHEME_PATTERN.test(baseUrl))
        throw new Error(_('Base URL needs a scheme such as https:// (got: %s)').format(baseUrl));
}

function createMessage(url, headers) {
    const message = Soup.Message.new('GET', url);
    if (!message)
        throw new Error(_('Not a valid URL: %s').format(url));

    for (const [key, value] of Object.entries(headers))
        message.request_headers.replace(key, value);

    return message;
}

function joinUrl(base, path) {
    if (URL_SCHEME_PATTERN.test(path))
        return path;

    return `${base.replace(/\/$/, '')}/${path.replace(/^\//, '')}`;
}

function parseBadgePercentage(svg) {
    const match = BADGE_PERCENTAGE_PATTERN.exec(svg);
    return match ? Number.parseFloat(match[1].replace(',', '.')) : null;
}

export class MonitorFetcher {
    constructor() {
        this._retryTimeouts = new Set();
        this._session = new Soup.Session({
            user_agent: USER_AGENT,
            timeout: TIMEOUT_SECONDS,
        });
    }

    destroy() {
        for (const id of this._retryTimeouts)
            GLib.Source.remove(id);
        this._retryTimeouts.clear();

        this._session.abort();
        this._session = null;
    }

    async fetch(config, cancellable) {
        assertValidBaseUrl(config.baseUrl);

        switch (config.apiMode) {
        case 'metrics':
            return this._fetchMetrics(config, cancellable);
        case 'api-key':
            return this._fetchPrivateApi(config, cancellable);
        default:
            return this._fetchStatusPage(config, cancellable);
        }
    }

    async fetchUptimePercent(monitorId, config, cancellable) {
        const url = joinUrl(config.baseUrl, `api/badge/${encodeURIComponent(monitorId)}/uptime/24h`);
        const svg = await this._request(url, { Accept: 'image/svg+xml,*/*;q=0.8' }, cancellable);
        return parseBadgePercentage(svg);
    }

    async _fetchStatusPage(config, cancellable) {
        const slug = encodeURIComponent(config.statusPageSlug || 'default');
        const template = config.statusPageEndpoint || 'status/{{slug}}/status.json';
        const endpoint = template.includes('{{slug}}') ? template.replace('{{slug}}', slug) : `${template}/${slug}`;

        const url = joinUrl(config.baseUrl, config.statusPageJsonUrl || endpoint);
        const text = await this._request(url, { Accept: 'application/json' }, cancellable);
        return normalizeStatusPage(JSON.parse(text));
    }

    async _fetchPrivateApi(config, cancellable) {
        if (!config.apiKey)
            throw new Error(_('API token is not available.'));

        const url = joinUrl(config.baseUrl, config.apiEndpoint || 'api/monitor');
        const text = await this._request(url, {
            Accept: 'application/json',
            Authorization: config.apiKey,
        }, cancellable);
        return normalizeApi(JSON.parse(text));
    }

    async _fetchMetrics(config, cancellable) {
        if (!config.apiKey)
            throw new Error(_('API token is not available.'));

        const credentials = GLib.base64_encode(new TextEncoder().encode(`:${config.apiKey}`));
        const url = joinUrl(config.baseUrl, config.metricsEndpoint || 'metrics');
        const text = await this._request(url, {
            Accept: 'text/plain',
            Authorization: `Basic ${credentials}`,
        }, cancellable);
        return normalizeMetrics(text);
    }

    async _request(url, headers, cancellable) {
        let delay = RETRY_DELAY_MS;

        for (let attempt = 1; ; attempt++) {
            const message = createMessage(url, headers);

            try {
                const bytes = await this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable);
                const status = message.get_status();
                if (status < 200 || status >= 300)
                    throw new Error(`HTTP ${status}`);

                return new TextDecoder().decode(bytes.toArray());
            } catch (error) {
                if (cancellable.is_cancelled() || attempt === MAX_ATTEMPTS)
                    throw error;
            }

            await this._wait(delay);
            delay *= RETRY_BACKOFF;
        }
    }

    _wait(milliseconds) {
        return new Promise(resolve => {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
                this._retryTimeouts.delete(id);
                resolve();
                return GLib.SOURCE_REMOVE;
            });
            this._retryTimeouts.add(id);
        });
    }
}
