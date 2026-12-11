import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { BADGE_HEIGHT, formatPercentage } from './badges.js';
import { _, ngettext } from '../utils/i18n.js';

const STATUS_CLASSES = {
    up: 'ok',
    degraded: 'warn',
    maintenance: 'warn',
    down: 'fail',
    unknown: 'unknown',
};

// GNOME Shell 48 added St.BoxLayout:orientation and GNOME Shell 51 removed
// :vertical, so neither property covers the whole supported range.
const VERTICAL_LAYOUT = Number.parseInt(Config.PACKAGE_VERSION) >= 48
    ? { orientation: Clutter.Orientation.VERTICAL }
    : { vertical: true };

export function setStatusClass(actor, status) {
    for (const name of Object.values(STATUS_CLASSES))
        actor.remove_style_class_name(name);
    actor.add_style_class_name(STATUS_CLASSES[status]);
}

function formatRelativeTime(dateTime) {
    const elapsed = GLib.DateTime.new_now_utc().difference(dateTime) / GLib.TIME_SPAN_SECOND;
    const seconds = Math.max(0, Math.floor(elapsed));
    if (seconds < 60)
        return ngettext('%d second ago', '%d seconds ago', seconds).format(seconds);

    const minutes = Math.floor(seconds / 60);
    if (minutes < 60)
        return ngettext('%d minute ago', '%d minutes ago', minutes).format(minutes);

    const hours = Math.floor(minutes / 60);
    if (hours < 24)
        return ngettext('%d hour ago', '%d hours ago', hours).format(hours);

    const days = Math.floor(hours / 24);
    if (days < 7)
        return ngettext('%d day ago', '%d days ago', days).format(days);

    const weeks = Math.floor(days / 7);
    return ngettext('%d week ago', '%d weeks ago', weeks).format(weeks);
}

const MonitorRow = GObject.registerClass(
class MonitorRow extends St.BoxLayout {
    constructor(statusIcon) {
        super({ style_class: 'kuma-list-row', x_expand: true });

        this._dot = new St.Icon({
            gicon: statusIcon,
            style_class: 'kuma-status-dot',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._name = new St.Label({
            style_class: 'kuma-monitor-name',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        // St.Icon is always square and would stretch the wide badge, so draw it as a background image.
        this._badge = new St.Widget({
            style_class: 'kuma-badge-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this.add_child(this._dot);
        this.add_child(this._name);
        this.add_child(this._badge);
        this._latency = this._addValueLabel('kuma-monitor-latency');
        this._uptime = this._addValueLabel('kuma-monitor-uptime');
        this._lastCheck = this._addValueLabel('kuma-monitor-last-check');
    }

    _addValueLabel(styleClass) {
        const label = new St.Label({
            style_class: styleClass,
            y_align: Clutter.ActorAlign.CENTER,
            x_align: Clutter.ActorAlign.END,
        });
        this.add_child(label);
        return label;
    }

    update(monitor, showLatency) {
        this._name.text = monitor.name;
        setStatusClass(this._dot, monitor.status);

        this._latency.visible = showLatency;
        this._latency.text = monitor.latencyMs === null ? _('n/a') : `${monitor.latencyMs} ms`;

        this._badge.visible = monitor.badge !== null;
        if (monitor.badge) {
            const { path, width } = monitor.badge;
            this._badge.style =
                `background-image: url("${Gio.File.new_for_path(path).get_uri()}"); ` +
                `background-size: ${width}px ${BADGE_HEIGHT}px; width: ${width}px; height: ${BADGE_HEIGHT}px;`;
        }

        this._uptime.visible = monitor.badge === null && monitor.uptime24h !== null;
        if (this._uptime.visible)
            this._uptime.text = `24h ${formatPercentage(monitor.uptime24h)}`;

        this._lastCheck.visible = monitor.lastCheck !== null;
        if (monitor.lastCheck)
            this._lastCheck.text = formatRelativeTime(monitor.lastCheck);
    }
});

export const MonitorList = GObject.registerClass(
class MonitorList extends PopupMenu.PopupBaseMenuItem {
    constructor(statusIcon) {
        super({ reactive: false, can_focus: false });

        this._statusIcon = statusIcon;
        this._rows = new Map();

        const scrollView = new St.ScrollView({
            style_class: 'kuma-scroll-view',
            overlay_scrollbars: true,
        });
        scrollView.set_policy(St.PolicyType.NEVER, St.PolicyType.AUTOMATIC);

        this._list = new St.BoxLayout({ style_class: 'kuma-monitor-list', ...VERTICAL_LAYOUT });
        scrollView.add_child(this._list);
        this.add_child(scrollView);
    }

    update(monitors, showLatency) {
        const ids = new Set(monitors.map(monitor => monitor.id));
        for (const [id, row] of this._rows) {
            if (!ids.has(id)) {
                row.destroy();
                this._rows.delete(id);
            }
        }

        monitors.forEach((monitor, index) => {
            let row = this._rows.get(monitor.id);
            if (!row) {
                row = new MonitorRow(this._statusIcon);
                this._rows.set(monitor.id, row);
                this._list.add_child(row);
            }

            row.update(monitor, showLatency);
            this._list.set_child_at_index(row, index);
        });
    }
});
