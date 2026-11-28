import GLib from "gi://GLib";
import St from "gi://St";
import Clutter from "gi://Clutter";

import * as Main from "resource:///org/gnome/shell/ui/main.js";

// Tooltip for buttons in the menu: shows getText() below a button while the pointer rests on it.
// One instance can serve several buttons; only one tooltip is shown at a time.
export class HoverTooltip {
    constructor() {
        this._label = null;
        this._timeoutId = 0;
    }

    // getText: returns the text to show, or null for none.
    attach(button, getText) {
        button.connect("enter-event", () => { this._show(button, getText); return Clutter.EVENT_PROPAGATE; });
        button.connect("leave-event", () => { this.hide(); return Clutter.EVENT_PROPAGATE; });
        button.connect("clicked", () => this.hide());
        button.connect("notify::mapped", () => { if (!button.mapped) this.hide(); });
        button.connect("destroy", () => this.hide());
    }

    _show(button, getText) {
        this.hide();
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
            this._timeoutId = 0;
            const text = getText();
            if (text && button.mapped) this.showText(button, text);
            return GLib.SOURCE_REMOVE;
        });
    }

    // Shows text below actor right away, or updates the tooltip already shown.
    showText(actor, text) {
        if (!this._label) {
            this._label = new St.Label({ style_class: "song-info-panel-tooltip" });
            // Top chrome is stacked above the popup menu itself.
            Main.layoutManager.addTopChrome(this._label);
            this._label.opacity = 0;
            this._label.ease({ opacity: 255, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUAD });
        }
        this._label.text = text;
        const [x, y] = actor.get_transformed_position();
        const [, tipW] = this._label.get_preferred_width(-1);
        const monitor = Main.layoutManager.findMonitorForActor(actor);
        let tx = Math.floor(x + actor.width / 2 - tipW / 2);
        if (monitor) tx = Math.max(monitor.x + 6, Math.min(tx, monitor.x + monitor.width - tipW - 6));
        this._label.set_position(tx, Math.floor(y + actor.height));
    }

    hide() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        if (this._label) {
            this._label.remove_all_transitions();
            Main.layoutManager.removeChrome(this._label);
            this._label.destroy();
            this._label = null;
        }
    }
}
