import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { KumaIndicator } from './ui/indicator.js';

export default class UptimeKumaIndicatorExtension extends Extension {
    enable() {
        this._indicator = new KumaIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        this._indicator.destroy();
        this._indicator = null;
    }
}
