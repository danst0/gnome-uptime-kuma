import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { _ } from './utils/i18n.js';
import { MonitorFetcher } from './utils/network.js';

const MAX_SELECTED_SERVICES = 50;

export default class UptimeKumaPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        new PreferencesBuilder(settings, window, this.metadata);
    }
}

class PreferencesBuilder {
    constructor(settings, window, metadata) {
        this._settings = settings;
        this._window = window;
        this._metadata = metadata;

        this._availableServices = [];
        this._serviceDropdowns = [];
        this._autoFetchTimeoutId = 0;
        this._lastBaseUrl = '';
        this._lastApiKey = '';
        this._isFetching = false;
        this._cancellable = new Gio.Cancellable();
        this._fetcher = new MonitorFetcher();
        this._build();
        this._window.connect('close-request', () => this._cleanup());
    }

    _cleanup() {
        if (this._autoFetchTimeoutId) {
            GLib.Source.remove(this._autoFetchTimeoutId);
            this._autoFetchTimeoutId = 0;
        }
        this._cancellable.cancel();
        this._fetcher.destroy();
        return false;
    }

    _build() {
        const page = new Adw.PreferencesPage();

        this._buildConnectionGroup(page);
        this._buildServiceSelectionGroup(page);
        this._buildBehaviourGroup(page);
        this._buildAboutGroup(page);

        this._window.add(page);
        this._initialAutoFetch();
    }

    _buildConnectionGroup(page) {
        const group = new Adw.PreferencesGroup({ title: _('Connection'), description: _('Configure base URL and token for your Uptime Kuma metrics connection.') });

        const baseUrlRow = new Adw.EntryRow({ title: _('Base URL'), text: this._settings.get_string('base-url') });
        baseUrlRow.set_show_apply_button(false);
        baseUrlRow.connect('notify::text', row => {
            this._settings.set_string('base-url', row.text.trim());
            this._scheduleAutoFetch();
        });
        group.add(baseUrlRow);

        // Reset metrics endpoint to the schema default so users cannot override it
        this._settings.reset('metrics-endpoint');

        const tokenRow = new Adw.PasswordEntryRow({
            title: _('API token'),
            text: this._settings.get_string('api-key'),
            show_apply_button: false
        });
        tokenRow.connect('notify::text', row => {
            this._settings.set_string('api-key', row.text.trim());
            this._scheduleAutoFetch();
        });

        group.add(tokenRow);

        page.add(group);

        this._settings.set_string('api-mode', 'metrics');
    }

    _buildServiceSelectionGroup(page) {
        this._serviceGroup = new Adw.PreferencesGroup({
            title: _('Service Selection'),
            description: _('Select up to %d specific services to monitor. Leave empty to monitor all services.').format(MAX_SELECTED_SERVICES)
        });

        const addRow = new Adw.ActionRow({
            title: _('Add Service'),
            subtitle: _('Add another service to monitor')
        });
        const addButton = new Gtk.Button({
            icon_name: 'list-add-symbolic',
            valign: Gtk.Align.CENTER,
            halign: Gtk.Align.END,
            tooltip_text: _('Add service')
        });
        addButton.connect('clicked', () => this._addServiceRow());
        addRow.add_suffix(addButton);
        addRow.activatable_widget = addButton;
        this._addServiceRowWidget = addRow;
        this._serviceGroup.add(addRow);

        this._rebuildServiceRows();

        page.add(this._serviceGroup);
    }

    _rebuildServiceRows() {
        this._serviceDropdowns = [];
        this._serviceRows = [];

        const selectedServices = this._settings.get_strv('selected-services');

        if (selectedServices.length === 0) {
            this._createServiceRow(null, 0);
        } else {
            selectedServices.forEach((serviceId, index) => {
                this._createServiceRow(serviceId, index);
            });
        }

        this._updateAddButtonVisibility();
    }

    _createServiceRow(serviceId, index) {
        const serviceRow = new Adw.ActionRow({
            title: `${_('Service')} ${index + 1}`,
            subtitle: _('Select a service to monitor')
        });

        const stringList = new Gtk.StringList();

        const dropdown = new Gtk.DropDown({
            valign: Gtk.Align.CENTER,
            model: stringList,
            enable_search: true,
            search_match_mode: Gtk.StringFilterMatchMode.SUBSTRING
        });

        // Provide expression so built-in search can read strings from Gtk.StringObject
        dropdown.expression = new Gtk.PropertyExpression(Gtk.StringObject, null, 'string');

        dropdown._targetServiceId = serviceId;

        stringList.append(_('(None)'));
        dropdown.selected = 0;

        if (this._availableServices.length > 0) {
            for (const svc of this._availableServices) {
                stringList.append(`${svc.name} (ID: ${svc.id})`);
            }

            if (serviceId) {
                const idx = this._availableServices.findIndex(s => s.id === serviceId || s.name === serviceId);
                if (idx !== -1) {
                    dropdown.selected = idx + 1;
                }
            }
        } else if (serviceId) {
            stringList.append(`${serviceId} (${_('not loaded yet')})`);
            dropdown.selected = 1;
        }

        dropdown.connect('notify::selected', () => this._onServiceSelected());

        const deleteButton = new Gtk.Button({
            icon_name: 'user-trash-symbolic',
            valign: Gtk.Align.CENTER,
            tooltip_text: _('Remove service'),
            css_classes: ['flat', 'circular']
        });
        deleteButton.connect('clicked', () => this._removeServiceRow(serviceRow));

        serviceRow.add_suffix(dropdown);
        serviceRow.add_suffix(deleteButton);
        serviceRow.activatable_widget = dropdown;

        this._serviceDropdowns.push(dropdown);
        this._serviceRows.push(serviceRow);

        const addRowIndex = this._findRowIndex(this._addServiceRowWidget);
        if (addRowIndex > 0) {
            this._serviceGroup.remove(this._addServiceRowWidget);
            this._serviceGroup.add(serviceRow);
            this._serviceGroup.add(this._addServiceRowWidget);
        } else {
            this._serviceGroup.add(serviceRow);
        }

        return serviceRow;
    }

    _findRowIndex(row) {
        let index = 0;
        let child = this._serviceGroup.get_first_child();
        while (child) {
            if (child === row)
                return index;
            index++;
            child = child.get_next_sibling();
        }
        return -1;
    }

    _addServiceRow() {
        const currentCount = this._serviceDropdowns.length;
        if (currentCount >= MAX_SELECTED_SERVICES) {
            this._showError(_('Maximum of %d services reached').format(MAX_SELECTED_SERVICES));
            return;
        }

        this._createServiceRow(null, currentCount);
        this._updateAddButtonVisibility();
        this._onServiceSelected();
    }

    _removeServiceRow(row) {
        const index = this._serviceRows.indexOf(row);
        if (index === -1)
            return;

        this._serviceRows.splice(index, 1);
        this._serviceDropdowns.splice(index, 1);
        this._serviceGroup.remove(row);

        this._serviceRows.forEach((r, i) => {
            r.title = `${_('Service')} ${i + 1}`;
        });

        this._updateAddButtonVisibility();
        this._onServiceSelected();
    }

    _updateAddButtonVisibility() {
        const currentCount = this._serviceDropdowns.length;
        this._addServiceRowWidget.set_visible(currentCount < MAX_SELECTED_SERVICES);
    }

    async _fetchServices() {
        if (this._isFetching)
            return;
        this._isFetching = true;

        try {
            const monitors = await this._fetcher.fetch({
                baseUrl: this._settings.get_string('base-url').trim(),
                apiMode: 'metrics',
                apiKey: this._settings.get_string('api-key'),
            }, this._cancellable);

            this._availableServices = monitors.map(({ id, name }) => ({ id, name }));
            this._updateServiceDropdowns();
        } catch (error) {
            if (!this._cancellable.is_cancelled())
                this._showError(`${_('Failed to fetch services')}: ${error.message}`);
        } finally {
            this._isFetching = false;
        }
    }

    _updateServiceDropdowns() {
        this._isUpdatingDropdowns = true;

        try {
            for (let i = 0; i < this._serviceDropdowns.length; i++) {
                const dropdown = this._serviceDropdowns[i];
                const model = dropdown.model;

                const selectedServiceId = dropdown._targetServiceId || null;

                while (model.get_n_items() > 1) {
                    model.remove(1);
                }

                for (const service of this._availableServices) {
                    model.append(`${service.name} (ID: ${service.id})`);
                }

                if (selectedServiceId) {
                    const index = this._availableServices.findIndex(s => s.id === selectedServiceId || s.name === selectedServiceId);
                    if (index !== -1) {
                        dropdown.selected = index + 1;
                    } else {
                        dropdown.selected = 0;
                    }
                } else {
                    dropdown.selected = 0;
                }
            }
        } finally {
            this._isUpdatingDropdowns = false;
        }
    }

    _onServiceSelected() {
        if (this._isUpdatingDropdowns) {
            return;
        }

        const servicesLoaded = this._availableServices.length > 0;
        const selectedServices = [];

        for (const dropdown of this._serviceDropdowns) {
            // Until the list is loaded, a selected row is only a placeholder for the saved service.
            if (dropdown.selected === 0)
                dropdown._targetServiceId = null;
            else if (servicesLoaded)
                dropdown._targetServiceId = this._availableServices[dropdown.selected - 1].id;

            if (dropdown._targetServiceId)
                selectedServices.push(dropdown._targetServiceId);
        }

        this._settings.set_strv('selected-services', selectedServices);
    }

    _initialAutoFetch() {
        const baseUrl = this._settings.get_string('base-url');
        const apiKey = this._settings.get_string('api-key');

        if (baseUrl && apiKey) {
            this._lastBaseUrl = baseUrl;
            this._lastApiKey = apiKey;
            this._fetchServices();
        }
    }

    _scheduleAutoFetch() {
        if (this._autoFetchTimeoutId) {
            GLib.Source.remove(this._autoFetchTimeoutId);
            this._autoFetchTimeoutId = 0;
        }

        const baseUrl = this._settings.get_string('base-url');
        const apiKey = this._settings.get_string('api-key');

        if ((baseUrl !== this._lastBaseUrl || apiKey !== this._lastApiKey) && baseUrl && apiKey) {
            this._lastBaseUrl = baseUrl;
            this._lastApiKey = apiKey;

            this._autoFetchTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
                this._fetchServices();
                this._autoFetchTimeoutId = 0;
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _showError(message) {
        this._window.add_toast(new Adw.Toast({ title: message, timeout: 3 }));
    }

    _buildBehaviourGroup(page) {
        const group = new Adw.PreferencesGroup({ title: _('Behaviour') });

        const refreshRow = new Adw.SpinRow({
            title: _('Refresh interval (seconds)'),
            subtitle: _('Minimum 10 seconds.'),
            adjustment: new Gtk.Adjustment({
                lower: 10,
                upper: 3600,
                step_increment: 1,
                page_increment: 10,
                value: this._settings.get_int('refresh-seconds'),
            }),
        });
        refreshRow.connect('notify::value', row => this._settings.set_int('refresh-seconds', Math.max(10, Math.round(row.value))));
        group.add(refreshRow);

        const latencyRow = new Adw.SwitchRow({ title: _('Show latency'), subtitle: _('Displays ping measurements when available.'), active: this._settings.get_boolean('show-latency') });
        latencyRow.connect('notify::active', row => this._settings.set_boolean('show-latency', row.active));
        group.add(latencyRow);

        const showTextRow = new Adw.SwitchRow({ title: _('Show text in panel'), subtitle: _('Display status summary next to the indicator dot.'), active: this._settings.get_boolean('show-text') });
        showTextRow.connect('notify::active', row => this._settings.set_boolean('show-text', row.active));
        group.add(showTextRow);

        const showBadgesRow = new Adw.SwitchRow({
            title: _('Show uptime badges'),
            subtitle: _('Display the 24-hour uptime badge next to each monitor entry.'),
            active: this._settings.get_boolean('show-badges'),
        });
        showBadgesRow.connect('notify::active', row => this._settings.set_boolean('show-badges', row.active));
        group.add(showBadgesRow);

        const notificationsRow = new Adw.SwitchRow({
            title: _('Enable notifications'),
            subtitle: _('Show desktop notifications when a service goes offline.'),
            active: this._settings.get_boolean('enable-notifications'),
        });

        const notifyRecoveryRow = new Adw.SwitchRow({
            title: _('Notify on recovery'),
            subtitle: _('Show desktop notifications when a service comes back online.'),
            active: this._settings.get_boolean('notify-on-recovery'),
        });
        notifyRecoveryRow.connect('notify::active', row => this._settings.set_boolean('notify-on-recovery', row.active));

        notifyRecoveryRow.sensitive = this._settings.get_boolean('enable-notifications');

        notificationsRow.connect('notify::active', row => {
            this._settings.set_boolean('enable-notifications', row.active);
            notifyRecoveryRow.sensitive = row.active;
        });

        group.add(notificationsRow);
        group.add(notifyRecoveryRow);

        const demoRow = new Adw.SwitchRow({ title: _('Enable demo data'), subtitle: _('Use mock monitors when no base URL is configured.'), active: this._settings.get_boolean('demo-mode') });
        demoRow.connect('notify::active', row => this._settings.set_boolean('demo-mode', row.active));
        group.add(demoRow);

        const appearanceRow = new Adw.ActionRow({ title: _('Appearance') });
        const appearanceDropDown = Gtk.DropDown.new_from_strings([
            _('Normal'),
            _('Compact'),
        ]);
        appearanceDropDown.selected = this._settings.get_string('appearance') === 'compact' ? 1 : 0;
        appearanceDropDown.connect('notify::selected', widget => {
            this._settings.set_string('appearance', widget.selected === 1 ? 'compact' : 'normal');
        });
        appearanceRow.add_suffix(appearanceDropDown);
        appearanceRow.activatable_widget = appearanceDropDown;
        group.add(appearanceRow);

        const logRow = new Adw.ActionRow({ title: _('Log level') });
        const logDropDown = Gtk.DropDown.new_from_strings([
            _('Errors only'),
            _('Informational'),
            _('Debug'),
        ]);
        const levels = ['error', 'info', 'debug'];
        const currentLogLevel = this._settings.get_string('log-level');
        logDropDown.selected = Math.max(0, levels.indexOf(currentLogLevel));
        logDropDown.connect('notify::selected', widget => this._settings.set_string('log-level', levels[widget.selected]));
        logRow.add_suffix(logDropDown);
        logRow.activatable_widget = logDropDown;
        group.add(logRow);

        page.add(group);
    }

    _buildAboutGroup(page) {
        const group = new Adw.PreferencesGroup({ title: _('About') });

        const versionRow = new Adw.ActionRow({
            title: _('Version'),
            subtitle: this._metadata['version-name']
        });
        versionRow.set_sensitive(false);
        group.add(versionRow);

        const authorRow = new Adw.ActionRow({
            title: _('Author'),
            subtitle: 'Daniel Dumke'
        });
        authorRow.set_sensitive(false);
        group.add(authorRow);

        const githubRow = new Adw.ActionRow({
            title: _('GitHub'),
            subtitle: this._metadata.url,
            activatable: true
        });
        const linkButton = new Gtk.Button({
            icon_name: 'adw-external-link-symbolic',
            valign: Gtk.Align.CENTER,
            tooltip_text: _('Open on GitHub')
        });
        linkButton.connect('clicked', () => {
            Gtk.show_uri(this._window, this._metadata.url, 0);
        });
        githubRow.add_suffix(linkButton);
        githubRow.activatable_widget = linkButton;
        group.add(githubRow);

        const docsRow = new Adw.ActionRow({
            title: _('Documentation'),
            subtitle: _('Check the README for configuration examples.')
        });
        docsRow.set_sensitive(false);
        group.add(docsRow);

        page.add(group);
    }
}
