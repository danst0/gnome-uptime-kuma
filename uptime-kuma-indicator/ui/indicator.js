import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { BadgeRenderer } from './badges.js';
import { MonitorList, setStatusClass } from './monitorList.js';
import { MonitorFetcher } from '../utils/network.js';
import { aggregateMonitors, mockMonitors } from '../utils/parsers.js';
import { UptimeTracker } from '../utils/uptime-tracker.js';
import { _ } from '../utils/i18n.js';

const CACHE_DIR = GLib.build_filenamev([GLib.get_user_cache_dir(), 'uptime-kuma-indicator']);
const LOG_LEVELS = ['error', 'info', 'debug'];
// The prefs entries write on every keystroke, so coalesce the resulting
// refreshes instead of firing a request per character.
const SETTINGS_REFRESH_DEBOUNCE_MS = 500;
const UPTIME_CACHE_TTL_MS = 10 * 60 * 1000;

const KEYS_WITHOUT_REFRESH = ['refresh-seconds', 'appearance', 'log-level', 'show-text'];

export const KumaIndicator = GObject.registerClass(
class KumaIndicator extends PanelMenu.Button {
    constructor(extension) {
        super(0.0, extension.metadata.name, false);

        this._extension = extension;
        this._settings = extension.getSettings();
        this._refreshLoopId = 0;
        this._settingsRefreshId = 0;
        this._refreshCancellable = null;
        this._lastError = null;
        this._previousStates = new Map();
        this._uptimeCache = new Map();
        this._fetcher = new MonitorFetcher();
        this._badgeRenderer = new BadgeRenderer(GLib.build_filenamev([CACHE_DIR, 'badges']));
        this._uptimeTracker = new UptimeTracker(GLib.build_filenamev([CACHE_DIR, 'uptime-history.json']));

        const statusIcon = new Gio.FileIcon({
            file: extension.dir.resolve_relative_path('icons/kuma-status-symbolic.svg'),
        });
        this._buildPanelButton(statusIcon);
        this._buildMenu(statusIcon);

        this._loadSettings();
        this._settingsChangedId = this._settings.connect('changed', (settings, key) => this._onSettingChanged(key));
        this._sleepSubscriptionId = Gio.DBus.system.signal_subscribe(
            'org.freedesktop.login1',
            'org.freedesktop.login1.Manager',
            'PrepareForSleep',
            '/org/freedesktop/login1',
            null,
            Gio.DBusSignalFlags.NONE,
            (connection, sender, path, iface, signal, parameters) => this._onPrepareForSleep(parameters)
        );

        this._scheduleRefresh();
        this._refresh();
    }

    destroy() {
        if (this._refreshLoopId) {
            GLib.Source.remove(this._refreshLoopId);
            this._refreshLoopId = 0;
        }
        if (this._settingsRefreshId) {
            GLib.Source.remove(this._settingsRefreshId);
            this._settingsRefreshId = 0;
        }

        this._settings.disconnect(this._settingsChangedId);
        Gio.DBus.system.signal_unsubscribe(this._sleepSubscriptionId);

        this._refreshCancellable?.cancel();
        this._refreshCancellable = null;
        this._fetcher.destroy();
        this._fetcher = null;
        this._badgeRenderer.destroy();
        this._badgeRenderer = null;
        this._uptimeTracker.destroy();
        this._uptimeTracker = null;
        this._uptimeCache.clear();
        this._previousStates.clear();
        this._settings = null;
        this._extension = null;

        super.destroy();
    }

    _buildPanelButton(statusIcon) {
        this._box = new St.BoxLayout({ style_class: 'kuma-indicator-box', x_expand: true });
        this._dot = new St.Icon({
            gicon: statusIcon,
            style_class: 'kuma-indicator-dot unknown',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._summaryLabel = new St.Label({
            text: _('—/—'),
            style_class: 'kuma-indicator-summary',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._summaryLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        this._box.add_child(this._dot);
        this._box.add_child(this._summaryLabel);
        this.add_child(this._box);
    }

    _buildMenu(statusIcon) {
        this._monitorList = new MonitorList(statusIcon);
        this.menu.addMenuItem(this._monitorList);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._refreshItem = this.menu.addAction(_('Refresh now'), () => this._refresh());
        this._refreshItem.add_style_class_name('kuma-refresh-item');
        this._openItem = this.menu.addAction(_('Open Uptime Kuma'), () => this._openBaseUrl());
        this.menu.addAction(_('Preferences…'), () => this._extension.openPreferences());
        this.menu.addAction(_('About / Version'), () => this._showAbout());
    }

    _loadSettings() {
        const settings = this._settings;
        this._config = {
            baseUrl: settings.get_string('base-url').trim(),
            apiMode: settings.get_string('api-mode'),
            apiKey: settings.get_string('api-key'),
            statusPageSlug: settings.get_string('status-page-slug').trim(),
            statusPageEndpoint: settings.get_string('status-page-endpoint').trim(),
            statusPageJsonUrl: settings.get_string('status-page-json-url').trim(),
            apiEndpoint: settings.get_string('api-endpoint').trim(),
            metricsEndpoint: settings.get_string('metrics-endpoint').trim(),
            refreshSeconds: Math.max(10, settings.get_int('refresh-seconds')),
            showLatency: settings.get_boolean('show-latency'),
            showBadges: settings.get_boolean('show-badges'),
            selectedServices: settings.get_strv('selected-services'),
            enableNotifications: settings.get_boolean('enable-notifications'),
            notifyOnRecovery: settings.get_boolean('notify-on-recovery'),
            logLevel: LOG_LEVELS.indexOf(settings.get_string('log-level')),
        };

        this._summaryLabel.visible = settings.get_boolean('show-text');
        this._openItem.setSensitive(this._config.baseUrl !== '');

        const compact = settings.get_string('appearance') === 'compact';
        this._box.remove_style_class_name(compact ? 'kuma-appearance-normal' : 'kuma-appearance-compact');
        this._box.add_style_class_name(compact ? 'kuma-appearance-compact' : 'kuma-appearance-normal');
    }

    _onSettingChanged(key) {
        this._loadSettings();

        if (key === 'refresh-seconds')
            this._scheduleRefresh();
        else if (!KEYS_WITHOUT_REFRESH.includes(key))
            this._queueRefresh();
    }

    _onPrepareForSleep(parameters) {
        const [goingToSleep] = parameters.deep_unpack();

        // Connections do not survive suspend, so start over with a new session.
        this._cancelRefresh();
        this._fetcher.destroy();
        this._fetcher = new MonitorFetcher();

        if (!goingToSleep)
            this._refresh();
    }

    _scheduleRefresh() {
        if (this._refreshLoopId)
            GLib.Source.remove(this._refreshLoopId);
        this._refreshLoopId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, this._config.refreshSeconds, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _queueRefresh() {
        if (this._settingsRefreshId)
            GLib.Source.remove(this._settingsRefreshId);
        this._settingsRefreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTINGS_REFRESH_DEBOUNCE_MS, () => {
            this._settingsRefreshId = 0;
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelRefresh() {
        this._refreshCancellable?.cancel();
        this._refreshCancellable = null;
        this._refreshItem.setSensitive(true);
    }

    async _refresh() {
        if (this._refreshCancellable)
            return;

        const cancellable = new Gio.Cancellable();
        this._refreshCancellable = cancellable;
        this._refreshItem.setSensitive(false);

        try {
            const monitors = await this._fetchMonitors(cancellable);
            if (cancellable.is_cancelled())
                return;

            this._showMonitors(monitors);
            this._lastError = null;
        } catch (error) {
            if (cancellable.is_cancelled())
                return;

            this._showError(error);
        }

        this._refreshCancellable = null;
        this._refreshItem.setSensitive(true);
    }

    async _fetchMonitors(cancellable) {
        let monitors;
        if (this._config.baseUrl)
            monitors = await this._fetcher.fetch(this._config, cancellable);
        else
            monitors = mockMonitors();

        if (cancellable.is_cancelled())
            return [];

        // Match by ID or name: selections saved against Uptime Kuma 1.x metrics
        // used the monitor name as ID, while 2.x exposes a numeric monitor_id.
        const selected = new Set(this._config.selectedServices);
        if (selected.size > 0)
            monitors = monitors.filter(({ id, name }) => selected.has(id) || selected.has(name));

        this._uptimeTracker.record(monitors);
        await Promise.all(monitors.map(monitor => this._addUptime(monitor, cancellable)));
        return monitors;
    }

    async _addUptime(monitor, cancellable) {
        monitor.uptime24h ??= null;
        monitor.badge = null;

        if (!this._config.showBadges) {
            monitor.uptime24h = null;
            return;
        }

        try {
            if (monitor.uptime24h === null && this._config.baseUrl && /^\d+$/.test(monitor.id))
                monitor.uptime24h = await this._fetchUptime(monitor.id, cancellable);
        } catch (error) {
            this._log('debug', `Failed to fetch uptime of monitor ${monitor.id}: ${error.message}`);
        }

        if (cancellable.is_cancelled())
            return;

        monitor.uptime24h ??= this._uptimeTracker.uptimePercent(monitor.id);
        if (monitor.uptime24h === null)
            return;

        try {
            monitor.badge = await this._badgeRenderer.render(monitor.uptime24h);
        } catch (error) {
            this._log('debug', `Failed to render uptime badge: ${error.message}`);
        }
    }

    async _fetchUptime(monitorId, cancellable) {
        const cached = this._uptimeCache.get(monitorId);
        if (cached && Date.now() - cached.timestamp < UPTIME_CACHE_TTL_MS)
            return cached.percentage;

        const percentage = await this._fetcher.fetchUptimePercent(monitorId, this._config, cancellable);
        this._uptimeCache.set(monitorId, { percentage, timestamp: Date.now() });
        return percentage;
    }

    _showMonitors(monitors) {
        const summary = aggregateMonitors(monitors);
        this._summaryLabel.text = _('%d up / %d down').format(summary.up, summary.down);
        setStatusClass(this._dot, summary.status);

        this._monitorList.update(monitors, this._config.showLatency);
        if (this._config.enableNotifications)
            this._notifyStatusChanges(monitors);
    }

    _showError(error) {
        // Log an outage once instead of on every poll.
        if (error.message !== this._lastError)
            this._log('error', `Refresh failed: ${error.message}`);
        this._lastError = error.message;

        this._summaryLabel.text = _('Error');
        setStatusClass(this._dot, 'unknown');
    }

    _notifyStatusChanges(monitors) {
        for (const { id, name, status } of monitors) {
            const previous = this._previousStates.get(id);
            this._previousStates.set(id, status);

            if (previous === 'up' && ['down', 'degraded'].includes(status)) {
                Main.notify(_('Service Offline'), _('"%s" is now offline or degraded.').format(name));
                this._log('info', `Monitor ${name} (${id}) changed from ${previous} to ${status}`);
            } else if (['down', 'degraded'].includes(previous) && status === 'up' && this._config.notifyOnRecovery) {
                Main.notify(_('Service Recovered'), _('"%s" is back online.').format(name));
                this._log('info', `Monitor ${name} (${id}) changed from ${previous} to ${status}`);
            }
        }
    }

    _openBaseUrl() {
        try {
            Gio.AppInfo.launch_default_for_uri(this._config.baseUrl, global.create_app_launch_context(0, -1));
        } catch (error) {
            this._log('error', `Failed to open ${this._config.baseUrl}: ${error.message}`);
            Main.notify(_('Uptime Kuma Indicator'), _('Failed to open base URL.'));
        }
    }

    _showAbout() {
        Main.notify(_('Uptime Kuma Indicator'), _('Version %s').format(this._extension.metadata['version-name']));
    }

    _log(level, message) {
        if (LOG_LEVELS.indexOf(level) > this._config.logLevel)
            return;

        if (level === 'error')
            console.error(`[kuma-indicator] ${message}`);
        else
            console.log(`[kuma-indicator] ${message}`);
    }
});
