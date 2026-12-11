import GLib from 'gi://GLib';
import { _ } from './i18n.js';

const STATUS_PRIORITY = ['down', 'degraded', 'maintenance', 'unknown', 'up'];

function normalizeStatus(value) {
    if (value === null || value === undefined)
        return 'unknown';

    if (typeof value === 'number') {
        switch (value) {
        case 0:
            return 'down';
        case 1:
            return 'up';
        case 2:
            return 'degraded';
        case 3:
            return 'maintenance';
        default:
            return 'unknown';
        }
    }

    const normalized = String(value).toLowerCase();
    if (['up', 'online', 'operational', 'ok'].includes(normalized))
        return 'up';
    if (['degraded', 'warning', 'partial'].includes(normalized))
        return 'degraded';
    if (['down', 'offline', 'critical', 'error', 'fail'].includes(normalized))
        return 'down';
    if (['maintenance', 'maintenance_mode'].includes(normalized))
        return 'maintenance';

    return 'unknown';
}

function parseLatency(value) {
    if (value === null || value === undefined)
        return null;

    if (typeof value === 'number')
        return Math.round(value);

    const parsed = Number.parseFloat(value);
    if (Number.isNaN(parsed))
        return null;

    return Math.round(parsed);
}

function parseTimestamp(value) {
    if (!value)
        return null;

    if (typeof value === 'number') {
        if (value > 10_000_000_000)
            return GLib.DateTime.new_from_unix_utc(Math.floor(value / 1000));
        return GLib.DateTime.new_from_unix_utc(Math.floor(value));
    }

    return GLib.DateTime.new_from_iso8601(value, null);
}

function normalizeMonitor(monitor) {
    const status = normalizeStatus(monitor.status ?? monitor.statusClass);
    const latencyMs = parseLatency(monitor.ping ?? monitor.latency ?? monitor.responseTime);
    const lastCheck = parseTimestamp(monitor.lastCheck ?? monitor.lastHeartbeat ?? monitor.lastUpdated);

    return {
        id: String(monitor.id ?? monitor.slug ?? monitor.name ?? GLib.uuid_string_random()),
        name: monitor.name ?? monitor.title ?? _('Unnamed monitor'),
        status,
        latencyMs,
        lastCheck,
    };
}

export function normalizeStatusPage(payload) {
    const list = payload.monitors ?? payload.data ?? [];
    const entries = Array.isArray(list) ? list : (list.monitors ?? Object.values(list));
    return entries.map(normalizeMonitor);
}

export function normalizeApi(payload) {
    const entries = payload.monitors ?? payload.data ?? payload.result ?? [];
    return entries.map(normalizeMonitor);
}

function parsePrometheusLabels(labelString) {
    const labels = {};
    const regex = /([A-Za-z_][A-Za-z0-9_]*)="([^"\\]*(?:\\.[^"\\]*)*)"/g;
    let match;
    while ((match = regex.exec(labelString)) !== null)
        labels[match[1]] = match[2].replace(/\\(.)/g, '$1');

    return labels;
}

function parsePrometheusLine(line) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#'))
        return null;

    const match = /^([A-Za-z_][\w:]*)\{([^}]*)\}\s+([^\s]+)$/.exec(trimmed);
    if (!match)
        return null;

    const [, metric, labelString, valueString] = match;
    const value = Number(valueString);
    if (!Number.isFinite(value))
        return null;

    const labels = parsePrometheusLabels(labelString);
    return { metric, labels, value };
}

export function normalizeMetrics(text) {
    const monitors = new Map();

    for (const line of text.split('\n')) {
        const entry = parsePrometheusLine(line);
        if (!entry)
            continue;

        const { metric, labels, value } = entry;
        if (!labels.monitor_name)
            continue;

        const key = `${labels.monitor_name}::${labels.monitor_url ?? ''}`;
        const monitor = monitors.get(key) ?? {
            id: labels.monitor_id ?? labels.monitor_name,
            name: labels.monitor_name,
            status: 'unknown',
            latencyMs: null,
            lastCheck: null,
            certificateProblem: false,
        };

        switch (metric) {
        case 'monitor_status':
            monitor.status = normalizeStatus(value);
            break;
        case 'monitor_response_time':
            if (value >= 0)
                monitor.latencyMs = Math.round(value);
            break;
        case 'monitor_cert_days_remaining':
            monitor.certificateProblem ||= value < 0;
            break;
        case 'monitor_cert_is_valid':
            monitor.certificateProblem ||= value !== 1;
            break;
        case 'monitor_uptime_ratio':
            if (value >= 0 && value <= 1)
                monitor.uptime24h = value * 100;
            break;
        }

        monitors.set(key, monitor);
    }

    const result = [...monitors.values()];
    for (const monitor of result) {
        if (monitor.certificateProblem && monitor.status === 'up')
            monitor.status = 'degraded';
    }

    return result;
}

export function aggregateMonitors(monitors) {
    const summary = {
        up: 0,
        down: 0,
        degraded: 0,
        unknown: 0,
        total: 0,
        status: 'unknown',
    };

    let worstStatus = 'up';

    for (const monitor of monitors) {
        const { status } = monitor;
        if (status === 'down')
            summary.down++;
        else if (status === 'degraded' || status === 'maintenance')
            summary.degraded++;
        else if (status === 'up')
            summary.up++;
        else
            summary.unknown++;

        if (STATUS_PRIORITY.indexOf(status) < STATUS_PRIORITY.indexOf(worstStatus))
            worstStatus = status;

        summary.total++;
    }

    summary.status = worstStatus === 'maintenance' ? 'degraded' : worstStatus;
    if (summary.total === 0)
        summary.status = 'unknown';

    return summary;
}

export function mockMonitors() {
    const now = GLib.DateTime.new_now_utc();
    const create = (id, name, status, latencyMs, ageSeconds) =>
        ({ id, name, status, latencyMs, lastCheck: now.add_seconds(-ageSeconds) });

    return [
        create('demo-frontend', _('Frontend'), 'up', 185, 45),
        create('demo-gateway', _('API Gateway'), 'degraded', 420, 120),
        create('demo-database', _('Database'), 'down', null, 15),
        create('demo-jobs', _('Background Jobs'), 'up', 98, 360),
        create('demo-ping', _('External Ping'), 'unknown', null, 720),
    ];
}
