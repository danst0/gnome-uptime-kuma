# Uptime Kuma Indicator for GNOME Shell

<div align="center">

![GNOME Shell Extension](https://img.shields.io/badge/GNOME%20Shell-46%20%7C%2047%20%7C%2048%20%7C%2049%20%7C%2050%20%7C%2051-blue?style=flat-square&logo=gnome)
![License](https://img.shields.io/badge/license-GPL--3.0--or--later-green?style=flat-square)
![Version](https://img.shields.io/badge/version-1.6.0-orange?style=flat-square)

**Monitor your [Uptime Kuma](https://github.com/louislam/uptime-kuma) services directly from your GNOME desktop.**

[Features](#-features) • [Installation](#-installation) • [Configuration](#%EF%B8%8F-configuration) • [Screenshots](#-screenshots) • [Contributing](#-contributing)

</div>

---

## 📋 Overview

**Uptime Kuma Indicator** is a lightweight GNOME Shell extension that brings real-time monitoring data from your Uptime Kuma instance directly into your top panel. Stay informed about your services' health without opening a browser.

## ✨ Features

- **🎯 Real-time Monitoring**: Live status updates displayed in your GNOME top panel
- **🎨 Visual Status Indicator**: Colored health dot with textual summary (Up/Down/Total monitors)
- **📊 Detailed Popup**: Scrollable list showing each monitor's status, latency, and last check time
- **🔐 Flexible Authentication**: Support for:
  - Public status page JSON (no authentication)
  - Private REST API (token-based)
  - Prometheus metrics endpoint (API key)
- **⚙️ Highly Configurable**:
  - Customizable refresh intervals
  - Adjustable monitor display limits
  - Toggle latency visibility
  - Normal or compact appearance modes
  - Debug logging levels
- **🌍 Internationalized**: Full localization support (English, German, Swedish, Japanese)
- **🛡️ Robust Error Handling**: Graceful failures with informative tooltips and automatic retry logic
- **🧪 Demo Mode**: Test the UI with mock data before connecting to your instance
- **🔍 Keyboard-First Search**: Quickly filter monitors inside the dropdown via inline search with substring matching

## 🆕 What's New in 1.6.4

- 🔵 **Real status icons.** The status dots are now symbolic icons instead of text characters.
- 🌍 **Translations work.** German, Japanese and Swedish translations were shipped but never loaded.
- 🐛 **Clean shutdown.** Disabling the extension during a refresh no longer leaves requests and timers behind that access destroyed widgets.
- 💾 **Service selection is kept.** Adding or removing a service in the preferences before the list has loaded no longer clears the saved selection.
- ⚖️ **License fixed.** The extension package now ships the GPL-3.0-or-later license instead of CC BY-NC-SA.

<details>
<summary>Earlier releases</summary>

### 1.6.3

- 🧹 **Code cleanup for the extensions.gnome.org review.** The uptime tracker relies on its `Gio.Cancellable` instead of a destroyed flag, dead code and the GTK-only preferences fallback are gone, and panel spacing moved to the stylesheet.

### 1.6.2

- 💾 **Non-blocking uptime history.** The 24-hour uptime tracker now reads and writes `uptime-history.json` asynchronously, so GNOME Shell never waits on disk IO. This was required by the extensions.gnome.org review.

### 1.6.1

- 🟢 **Works with Uptime Kuma 2.x again.** Uptime Kuma 2 adds a `monitor_id` label to its Prometheus metrics, so monitors are now identified by numeric ID instead of by name. Service selections saved with 1.x stored names, matched nothing anymore and left the indicator grey with an empty list. The filter now matches by ID or name, and the preferences recognise the old name-based selections.
- 🔍 **Sharper uptime badges.** Badges are rasterized at 2× and drawn at their real aspect ratio instead of being squeezed into a square icon, so they stay crisp on HiDPI screens.

### 1.6.0

- 🏷️ **Uptime badges now work — and no longer show "N/A".** The badge feature used Uptime Kuma's public badge API, which only answers for monitors in *public groups* and only with numeric monitor IDs. In metrics mode (the default) Uptime Kuma 1.23 does not expose monitor IDs at all, so every badge came back as a grey "N/A" chip. Badges are now rendered locally from real uptime data, colored green/yellow/red like a shields.io badge, and are only shown when a percentage is actually known.
- 📈 **New uptime tracker.** The extension now keeps its own rolling 24-hour status history in `~/.cache/uptime-kuma-indicator/uptime-history.json`, so uptime percentages work for private monitors and any API mode without relying on Uptime Kuma's public badge endpoint. After a couple of poll cycles the badges fill in with real numbers.
- 🔢 **Reads `monitor_uptime_ratio` from Prometheus metrics.** When your Uptime Kuma is new enough to export uptime ratios, those are preferred and appear immediately without waiting for the tracker to warm up.

### 1.5.5

- 🐚 **GNOME Shell 51 support.** GNOME 51 removed `St.BoxLayout:vertical`, which stopped the extension from loading at all. Layouts now use `orientation` on Shell 48+ and keep the old property on 46/47, so a single build works across 46–51. Thanks to [@kefahi](https://github.com/kefahi) for [#8](https://github.com/danst0/gnome-uptime-kuma/pull/8).

### 1.5.4

- 🔇 **Far less log noise while configuring.** Every preferences entry writes on each keystroke, and each write immediately triggered a refresh — so typing a 25-character Base URL fired roughly 25 requests and 25 error lines into the journal. Settings-driven refreshes are now coalesced with a 500 ms debounce, leaving a single request once you stop typing.

### 1.5.3

- 📋 **Up to 50 monitors in the service picker.** The old limit of 10 was a preferences-only cap — the schema and the polling code never restricted anything — so selecting a subset of a larger instance now works as expected. Thanks to [@antonio24073](https://github.com/antonio24073) for [#7](https://github.com/danst0/gnome-uptime-kuma/pull/7) and to [@espensa](https://github.com/espensa) for reporting [#5](https://github.com/danst0/gnome-uptime-kuma/issues/5).
- 🔗 **A malformed Base URL now tells you what is wrong.** Leaving off the scheme (`localhost:3001` instead of `http://localhost:3001`) used to fail with an opaque `message is null` TypeError; you now get a clear message in the preferences dialog and in the log. A stray space around the URL is tolerated too.
- 🔤 **Translation refresh.** The service-selection strings carry a placeholder instead of a hardcoded number, and the Swedish and Japanese catalogs no longer advertise a stale limit of 4 services.

### 1.5.2

- 🐚 **GNOME Shell 50 support.** The extension is now declared compatible with GNOME 50 (Fedora 44), so it no longer shows up as "Out of date" on those systems. No code changes were required for the bump.
- 🔤 **1.5.1 translation refresh** is still included: all locales (English, German, Japanese, Swedish) cover the latest service-selection UI and About dialog strings.
- 🌙 **1.5 suspend/resume improvements** remain in place: automatic network session rebuild after wake and extra logging around recovery.

Upgrading from earlier releases still includes the monitor picker and UI refinements introduced in 1.3/1.4.

</details>

## 📦 Requirements

- **GNOME Shell**: Version 46, 47, 48, 49, 50, or 51
- **Dependencies**: GJS with Soup 3 and libadwaita 1.4+
- **Uptime Kuma**: Version 0.10+ with one of:
  - Public status page enabled
  - API access token
  - Prometheus metrics endpoint with authentication

## 🚀 Installation

### From GNOME Extensions Website (Recommended)

Install directly from [extensions.gnome.org](https://extensions.gnome.org/extension/8710/uptime-kuma-indicator/):

1. Visit the [extension page](https://extensions.gnome.org/extension/8710/uptime-kuma-indicator/)
2. Click the **ON/OFF** toggle to install
3. The extension will be automatically downloaded and enabled
4. Configure via the preferences dialog (click the extension icon → settings gear)

### Quick Install from Source

From the project root directory:

```bash
make install
```

Then reload GNOME Shell:
- **Xorg**: Press <kbd>Alt</kbd> + <kbd>F2</kbd>, type `r`, and press <kbd>Enter</kbd>
- **Wayland**: Log out and log back in

Finally, enable the extension:

```bash
gnome-extensions enable uptime-kuma-indicator@uptime.dumke.me
```

### Manual Installation

1. **Copy the extension files**:

   ```bash
   mkdir -p ~/.local/share/gnome-shell/extensions
   cp -r uptime-kuma-indicator ~/.local/share/gnome-shell/extensions/uptime-kuma-indicator@uptime.dumke.me
   ```

2. **Compile the GSettings schema**:

   ```bash
   glib-compile-schemas ~/.local/share/gnome-shell/extensions/uptime-kuma-indicator@uptime.dumke.me/schemas
   ```

3. **Reload GNOME Shell** (see above)

4. **Enable the extension**:
   - Via command line: `gnome-extensions enable uptime-kuma-indicator@uptime.dumke.me`
   - Or use GNOME Extensions app

## ⚙️ Configuration

Access the preferences dialog by clicking the extension icon and selecting the settings gear icon.

### Connection Settings

| Setting | Description |
|---------|-------------|
| **Base URL** | Full URL of your Uptime Kuma instance (e.g., `https://status.example.com`) |
| **API Mode** | Choose your authentication method:<br/>• Status page JSON (public)<br/>• Private API (token)<br/>• Prometheus metrics (API key) |
| **Status Page Slug** | Slug for public status pages (e.g., `status-main`) |
| **API Endpoint** | Relative path for REST API (default: `api/monitor`) |
| **API Token/Key** | Stored unencrypted in GSettings (dconf) |

> **Note:** When using metrics mode the endpoint path is always the default `metrics` route to avoid accidental misconfiguration.

### Display Settings

| Setting | Description |
|---------|-------------|
| **Refresh Interval** | Update frequency in seconds (minimum: 10s) |
| **Maximum Monitors** | Limit number of monitors shown in popup |
| **Show Latency** | Display response times for each monitor |
| **Appearance** | Toggle between normal and compact mode |
| **Demo Data** | Enable test data when no URL is configured |
| **Log Level** | Control logging verbosity (Errors/Info/Debug) |

## 📸 Screenshots

### Panel Indicator
![Panel indicator showing monitor status](screenshots/widget.png)

### Settings Dialog
![Preferences window with configuration options](screenshots/settings.png)

## 🔧 Development

### Setup Development Environment

```bash
# Clone the repository
git clone https://github.com/danst0/gnome-uptime-kuma.git
cd gnome-uptime-kuma

# Work in the extension directory
cd uptime-kuma-indicator

# Compile schemas after making changes
glib-compile-schemas schemas
```

### Testing

```bash
# View extension logs
journalctl -f -o cat /usr/bin/gnome-shell | grep -i "kuma-indicator"

# Test preferences dialog standalone
gnome-extensions prefs uptime-kuma-indicator@uptime.dumke.me
```

### Build for Distribution

```bash
# From project root
make pack

# The packaged extension is written to the project root as
# uptime-kuma-indicator@uptime.dumke.me.shell-extension.zip
```

## 🐛 Troubleshooting

### Extension doesn't appear after installation
- Ensure GNOME Shell was reloaded after installation
- Check that the extension is enabled: `gnome-extensions list`
- View logs for errors: `journalctl -f -o cat /usr/bin/gnome-shell`

### No data displayed
- Verify your Base URL is correct and accessible
- Check that the selected API mode matches your Uptime Kuma configuration
- For private API/metrics, ensure your token/key is valid
- Try enabling Demo Data to verify the UI is working

### Connection errors
- Confirm your Uptime Kuma instance is running and reachable
- Check firewall settings if connecting to a remote instance
- For custom deployments, adjust status page or REST API endpoints as needed (metrics mode always uses the default path)

## 🤝 Contributing

Contributions are welcome! Here's how you can help:

1. **Fork** the repository
2. **Create** a feature branch (`git checkout -b feature/amazing-feature`)
3. **Commit** your changes (`git commit -m 'Add amazing feature'`)
4. **Push** to the branch (`git push origin feature/amazing-feature`)
5. **Open** a Pull Request

### Areas for Contribution

- 🌐 Additional language translations
- 🐛 Bug fixes and error handling improvements
- ✨ New features (please open an issue first to discuss)
- 📖 Documentation improvements
- 🎨 UI/UX enhancements

## 📝 Project Structure

```
uptime-kuma-indicator/
├── extension.js          # Main extension logic and panel indicator
├── prefs.js             # Preferences dialog UI
├── metadata.json        # Extension metadata
├── stylesheet.css       # Custom styling
├── schemas/            # GSettings schema definitions
├── locale/             # Translations (en, de, sv, ja)
└── utils/              # Helper modules
    ├── network.js      # HTTP client and parsers
    ├── parsers.js      # Data parsing utilities
    └── i18n.js         # Internationalization helpers
```

## 🔄 Behavior Notes

- Polling automatically stops when the extension is disabled or removed
- Network requests timeout after 8 seconds with exponential backoff (3 retries)
- Failed endpoints turn the indicator grey and show error details in tooltip
- Relative timestamps refresh with each poll cycle
- The API token is stored unencrypted in GSettings (dconf), readable by any process running as your user

## 📄 License

This project is licensed under the GNU General Public License v3.0 or later. See the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- [Uptime Kuma](https://github.com/louislam/uptime-kuma) - The fantastic self-hosted monitoring tool
- GNOME Shell Extension developers for excellent documentation
- All contributors and users who provide feedback

## 🔗 Links

- **Repository**: [github.com/danst0/gnome-uptime-kuma](https://github.com/danst0/gnome-uptime-kuma)
- **Uptime Kuma**: [github.com/louislam/uptime-kuma](https://github.com/louislam/uptime-kuma)
- **Report Issues**: [github.com/danst0/gnome-uptime-kuma/issues](https://github.com/danst0/gnome-uptime-kuma/issues)

---

<div align="center">

**Made with ❤️ for the GNOME and Uptime Kuma communities**

If you find this extension useful, please ⭐ star the repository!

</div>
<script src="https://liberapay.com/danst0/widgets/button.js"></script>
<noscript><a href="https://liberapay.com/danst0/donate"><img alt="Donate using Liberapay" src="https://liberapay.com/assets/widgets/donate.svg"></a></noscript>
