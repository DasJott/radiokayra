import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import Gdk from "gi://Gdk";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Graphene from "gi://Graphene";
import Cairo from "cairo";

import * as Channels from "./channels.js";
import * as YtdlpHandler from "./ytdlphandler.js";
import * as Utils from "./utils.js";
import * as Constants from "./constants.js";
import * as PrefsUi from "./prefsui.js";
import { gettext as _, } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

const LOGO_SIZE = 32; // logical px
const DRAG_THRESHOLD = 4; // px the pointer has to move before a press on the handle starts dragging
const AUTOSCROLL_EDGE = 48; // px from the top / bottom of the page where dragging scrolls it
const AUTOSCROLL_STEP = 8; // px per frame

// Marker at the end of a row, like in the panel menu: an animated equalizer in the accent color while the
// station plays, a check mark when it is the selected station but stopped (or animations are turned off).
function createStationMarker() {
    const box = new Gtk.Box({ valign: Gtk.Align.CENTER, width_request: 16 });
    const equalizer = new Gtk.DrawingArea({
        content_width: 16,
        content_height: 16,
        css_classes: ["accent"],
        tooltip_text: _("Playing"),
        visible: false,
    });
    const check = new Gtk.Image({
        icon_name: Constants.ICON_CHANNEL_ADDED,
        tooltip_text: _("Selected station"),
        visible: false,
    });
    box.append(equalizer);
    box.append(check);
    let time = 0;
    let tickId = 0;
    equalizer.set_draw_func((widget, cr, width, height) => {
        const color = widget.get_color();
        const barWidth = 3, gap = 2;
        const x0 = (width - (3 * barWidth + 2 * gap)) / 2;
        cr.setSourceRGBA(color.red, color.green, color.blue, color.alpha);
        cr.setLineWidth(barWidth);
        cr.setLineCap(Cairo.LineCap.ROUND);
        for (let i = 0; i < 3; i++) {
            const level = 0.3 + 0.7 * Math.abs(Math.sin(time * Constants.EQ_SPEEDS[i] + Constants.EQ_PHASES[i]));
            const x = x0 + i * (barWidth + gap) + barWidth / 2;
            const top = height - barWidth / 2 - level * (height - barWidth);
            cr.moveTo(x, height - barWidth / 2);
            cr.lineTo(x, Math.min(top, height - barWidth / 2 - 0.5));
            cr.stroke();
        }
        cr.$dispose();
    });
    const setState = (playing, current) => {
        const animate = playing && Gtk.Settings.get_default().gtk_enable_animations;
        equalizer.visible = animate;
        check.visible = !animate && (playing || current);
        if (animate && !tickId) {
            tickId = equalizer.add_tick_callback((widget, clock) => {
                time = clock.get_frame_time() / 1000000;
                widget.queue_draw();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!animate && tickId) {
            equalizer.remove_tick_callback(tickId);
            tickId = 0;
        }
    };
    return { widget: box, setState };
}

export const StationsPageHandler = class StationsPageHandler {
    constructor(panelBlasterPrefs) {
        this._panelBlasterPrefs = panelBlasterPrefs;
        this._window = panelBlasterPrefs._window;
    }
    clear() {
        this._stopAutoscroll();
        for (const id of this._markerHandlers ?? []) this._settings?.disconnect(id);
        this._markerHandlers = [];
        if (this._animationsHandler) Gtk.Settings.get_default().disconnect(this._animationsHandler);
        this._animationsHandler = 0;
        this._settings = null;
        this._channelGroup = null;
        this._listBox = null;
        this._overlay = null;
        this._scrolled = null;
        this._stationsPage = null;
        this._rows = null;
    }
    async createPage() {
        this._stationsPage = new Adw.PreferencesPage();
        this._stationsPage.title = _("Stations");
        this._stationsPage.description = _("Add, edit and delete radio stations and channels.");
        this._stationsPage.icon_name = Constants.ICON_STATIONS_PAGE;

        this._window.add(this._stationsPage);
        this._rows = [];
        this._channelGroup = new Adw.PreferencesGroup({ title: _("Stations and Channels") });

        const addNewButton = new Gtk.Button({
            valign: Gtk.Align.CENTER,
            icon_name: Constants.ICON_ADD_CHANNEL,
            css_classes: ["circular"],
            tooltip_text: _("Add a New Channel"),
        });
        addNewButton.connect("clicked", () => { this.openEditWindow(null); });
        this._channelGroup.set_header_suffix(addNewButton);

        // Own list (instead of the group's) so rows can be dragged; the overlay holds the dragged row.
        // The list scrolls inside its own card, which fills the page.
        const card = PrefsUi.createListCard((listBox) => {
            this._overlay = new Gtk.Overlay({ child: listBox, valign: Gtk.Align.START });
            return this._overlay;
        });
        this._listBox = card.listBox;
        card.setPlaceholder(_("No stations yet. Add one with + or find some on the Radio and Youtube pages."));
        this._scrolled = card.widget;
        this._channelGroup.vexpand = true;
        this._channelGroup.add(this._scrolled);
        this._setupDragging();

        // Which station plays is published by the extension (panelblastermenu.js).
        this._settings = this._panelBlasterPrefs.getSettings();
        // The selected station (check mark when stopped) is the last played one.
        this._markerHandlers = [Constants.SCHEMA_PLAYING_CHANNEL, Constants.SCHEMA_LAST_PLAYED].map((key) =>
            this._settings.connect(`changed::${key}`, () => this._updateMarkers()));
        this._animationsHandler = Gtk.Settings.get_default().connect("notify::gtk-enable-animations",
            () => this._updateMarkers());

        await this.populateChannels(this._channelGroup);
        this._stationsPage.add(this._channelGroup);
    }

    async populateChannels() {
        this._channelsReadWrite = new Channels.ChannelsReadWrite(this._panelBlasterPrefs.path);
        this._channels = await this._channelsReadWrite.getChannels();
        if (this._channels === null) {
            // Loading failed: keep _channels null so editing stays disabled and the file is not overwritten.
            console.error(`${Constants.LOG_PREFIX_PREPS} ${Constants.LOG_FAILED_TO_LOAD_JSON}`);
            return;
        }
        this._channels.sort((a, b) => parseInt(a.order) - parseInt(b.order));

        for (let index = 0; index < this._channels.length; ++index) {
            let channelData = this._channels[index];
            let channelInfo = new Channels.ChannelInfo(
                channelData.id,
                channelData.name,
                channelData.uri,
                channelData.order,
                channelData.useYtdlp,
                false
            );
            this.fillChannelRow(channelInfo);
        }
    }
    // Row: [drag handle] [logo] name ... [playing animation] [edit] [delete].
    // ghost: the copy that follows the pointer while dragging (no handlers).
    _createRow(channelInfo, ghost = false) {
        // Activatable (hover highlight); a click on the row opens the edit dialog.
        const row = new Adw.ActionRow({ title: channelInfo.name, activatable: !ghost });
        row.name = channelInfo.id;

        const handle = new Gtk.Box({ css_classes: ["pb-drag-handle"], valign: Gtk.Align.CENTER });
        handle.append(new Gtk.Image({ icon_name: Constants.ICON_DRAG_HANDLE, can_target: false }));
        if (!ghost) {
            handle.set_cursor_from_name("grab");
            handle.tooltip_text = _("Drag to change the order (keyboard: Alt+Up / Alt+Down)");
        }
        row._pbHandle = handle;
        // add_prefix() puts each widget in front of the previous ones: logo first, so the handle ends up leftmost.
        const logo = PrefsUi.createImageTile(LOGO_SIZE, LOGO_SIZE);
        logo.showFile(Utils.getThumbnailPath(channelInfo.id));
        row.add_prefix(logo.widget);
        row.add_prefix(handle);

        const marker = createStationMarker();
        row._pbMarker = marker;
        row.add_suffix(marker.widget);

        const editButton = new Gtk.Button({
            valign: Gtk.Align.CENTER,
            icon_name: Constants.ICON_EDIT_CHANNEL,
            css_classes: ["flat", "circular"],
            tooltip_text: _("Edit"),
        });
        row.add_suffix(editButton);

        const deleteButton = new Gtk.Button({
            valign: Gtk.Align.CENTER,
            icon_name: Constants.ICON_DELETE_CHANNEL,
            css_classes: ["flat", "circular", "error"],
            tooltip_text: _("Delete"),
        });
        row.add_suffix(deleteButton);

        if (!ghost) {
            editButton.connect("clicked", () => { this.openEditWindow(row); });
            row.connect("activated", () => { this.openEditWindow(row); });
            deleteButton.connect("clicked", () => {
                this._listBox.remove(row);
                this.removeChannel(row);
            });
            // Keyboard alternative to dragging.
            const keys = new Gtk.EventControllerKey();
            keys.connect("key-pressed", (_controller, keyval, _keycode, state) => {
                if (!(state & Gdk.ModifierType.ALT_MASK)) return false;
                if (keyval === Gdk.KEY_Up) return this._moveRowBy(row, -1);
                if (keyval === Gdk.KEY_Down) return this._moveRowBy(row, 1);
                return false;
            });
            row.add_controller(keys);
        }
        return row;
    }
    fillChannelRow(channelInfo) {
        const row = this._createRow(channelInfo);
        this._rows.push(row);
        this._listBox.append(row);
        this._updateMarker(row);
    }
    _updateMarker(row) {
        if (!this._settings) return;
        row._pbMarker.setState(row.name === this._settings.get_string(Constants.SCHEMA_PLAYING_CHANNEL),
            row.name === this._settings.get_string(Constants.SCHEMA_LAST_PLAYED));
    }
    _updateMarkers() {
        for (const row of this._rows) this._updateMarker(row);
    }
    removeChannel(row) {
        let id = row.name;
        for (let index = 0; index < this._channels.length; ++index) {
            let channelData = this._channels[index];
            if (channelData.id === id) {
                this._channels.splice(index, 1);
                // Keep the row list in sync with the list box.
                const rowIndex = this._rows.indexOf(row);
                if (rowIndex >= 0) this._rows.splice(rowIndex, 1);
                this.writeChannels();

                //Delete thumbnail, if exists
                let thumbNailPath = Utils.getThumbnailPath(id);
                let thumbNailFile = Gio.file_new_for_path(thumbNailPath);
                if (thumbNailFile.query_exists(null)) thumbNailFile.delete(null);

                break;
            }
        }
    }
    writeChannels() {
        this._panelBlasterPrefs._channelsChanged = true;
        this._channels.sort((a, b) => parseInt(a.order) - parseInt(b.order));
        for (let index = 0; index < this._channels.length; ++index) this._channels[index].order = index;

        this._channelsReadWrite.writeChannelsFile(this._channels);

        // Live-update the panel popup menu while the settings window is still open.
        try {
            this._panelBlasterPrefs.getSettings().set_string(Constants.SCHEMA_CHANNELS_CHANGE_EVENT, Utils.uuidv4());
        } catch (e) {
            console.warn(`${Constants.LOG_PREFIX_CHANNELS} [${e}]`);
        }

        // Keep the "already added" state of the search result buttons in sync.
        this._panelBlasterPrefs._searchRadioPageHandler?.refreshAddButtons();
        this._panelBlasterPrefs._searchYoutubePageHandler?.refreshAddButtons();
    }

    // Moves a row to a new position in the list and saves the new order.
    _moveRow(row, newIndex) {
        const oldIndex = this._rows.indexOf(row);
        newIndex = Math.max(0, Math.min(newIndex, this._rows.length - 1));
        if (oldIndex < 0 || oldIndex === newIndex) return;
        this._rows.splice(oldIndex, 1);
        this._rows.splice(newIndex, 0, row);
        const hadFocus = row.has_focus;
        this._listBox.remove(row);
        this._listBox.insert(row, newIndex);
        if (hadFocus) row.grab_focus();
        // The channel order follows the rows.
        const position = new Map(this._rows.map((r, index) => [r.name, index]));
        for (const channel of this._channels) channel.order = position.get(channel.id) ?? channel.order;
        this.writeChannels();
    }
    _moveRowBy(row, delta) {
        this._moveRow(row, this._rows.indexOf(row) + delta);
        return true;
    }

    // ---- Dragging rows up and down ----
    //
    // Own row dragging, not GTK DnD (its drag icon can leave the window). The gesture is on the overlay because
    // the dragged row gets hidden.
    _setupDragging() {
        const gesture = new Gtk.GestureDrag();
        gesture.connect("drag-begin", (g, x, y) => this._onDragBegin(g, x, y));
        gesture.connect("drag-update", (g, dx, dy) => this._onDragUpdate(dy));
        gesture.connect("drag-end", () => this._onDragEnd(false));
        gesture.connect("cancel", () => this._onDragEnd(true));
        this._overlay.add_controller(gesture);
        this._drag = null;
    }
    _onDragBegin(gesture, x, y) {
        const picked = this._overlay.pick(x, y, Gtk.PickFlags.DEFAULT);
        const row = this._rows.find((r) => picked && (picked === r._pbHandle || picked.is_ancestor(r._pbHandle)));
        if (!row) {
            gesture.set_state(Gtk.EventSequenceState.DENIED);
            return;
        }
        gesture.set_state(Gtk.EventSequenceState.CLAIMED);
        this._drag = { row, startY: y, pointerY: y, active: false };
    }
    _startSorting() {
        const drag = this._drag;
        const [, bounds] = drag.row.compute_bounds(this._overlay);
        drag.rowTop = bounds.get_y();
        drag.rowHeight = bounds.get_height();
        drag.grabOffset = drag.startY - drag.rowTop;
        drag.fromIndex = this._rows.indexOf(drag.row);
        // Middle lines of the other rows in the list without the dragged one (where the target index changes).
        drag.others = this._rows.filter((r) => r !== drag.row);
        // compute_bounds, not get_height(): includes padding and border.
        let top = 0;
        drag.middles = drag.others.map((r) => {
            const [, rowBounds] = r.compute_bounds(r);
            const height = rowBounds.get_height();
            const middle = top + height / 2;
            top += height;
            return middle;
        });
        drag.target = -1;
        drag.gap = new Gtk.ListBoxRow({ css_classes: ["pb-drop-gap"], activatable: false, selectable: false, can_focus: false });

        // Copy of the row that follows the pointer.
        const ghostRow = this._createRow(this.getChannelInfoById(drag.row.name), true);
        this._updateMarker(ghostRow);
        drag.ghost = new Gtk.ListBox({
            selection_mode: Gtk.SelectionMode.NONE,
            css_classes: ["boxed-list", "pb-drag-ghost"],
            valign: Gtk.Align.START,
            can_target: false,
        });
        drag.ghost.append(ghostRow);
        this._overlay.add_overlay(drag.ghost);

        drag.row.visible = false;
        this._overlay.set_cursor_from_name("grabbing");
        drag.active = true;
    }
    _onDragUpdate(dy) {
        const drag = this._drag;
        if (!drag) return;
        // GTK reports the offset in the list's current coordinates, so scrolling is already included.
        drag.pointerY = drag.startY + dy;
        if (!drag.active) {
            if (Math.abs(dy) < DRAG_THRESHOLD) return;
            this._startSorting();
        }
        this._layoutDrag();
        this._updateAutoscroll();
    }
    // Places the copy (clamped to the list) and opens the gap at the target position.
    _layoutDrag() {
        const drag = this._drag;
        const [, listBounds] = this._listBox.compute_bounds(this._listBox);
        const maxTop = Math.max(0, listBounds.get_height() - drag.rowHeight);
        const ghostTop = Math.max(0, Math.min(drag.pointerY - drag.grabOffset, maxTop));
        drag.ghost.margin_top = Math.round(ghostTop);
        const center = ghostTop + drag.rowHeight / 2;
        let target = drag.middles.filter((middle) => middle < center).length;
        // Pushed against the top / bottom end: always the first / last place.
        if (ghostTop <= 0) target = 0;
        else if (ghostTop >= maxTop) target = drag.others.length;
        if (target === drag.target) return;
        drag.target = target;
        // The slit goes in front of the row that would follow (list positions count the hidden row too).
        if (drag.gap.get_parent()) this._listBox.remove(drag.gap);
        const after = drag.others[target];
        this._listBox.insert(drag.gap, after ? after.get_index() : -1);
    }
    _onDragEnd(cancelled) {
        const drag = this._drag;
        this._drag = null;
        this._stopAutoscroll();
        if (!drag?.active) return;
        this._overlay.remove_overlay(drag.ghost);
        if (drag.gap.get_parent()) this._listBox.remove(drag.gap);
        drag.row.visible = true;
        this._overlay.set_cursor(null);
        if (!cancelled && drag.target >= 0) this._moveRow(drag.row, drag.target);
    }

    // Scrolls the page while the pointer is near its top or bottom edge.
    _updateAutoscroll() {
        const scrolled = this._overlay.get_ancestor(Gtk.ScrolledWindow.$gtype);
        if (!scrolled) return;
        const point = new Graphene.Point();
        point.init(0, this._drag.pointerY);
        const [ok, inScrolled] = this._overlay.compute_point(scrolled, point);
        if (!ok) return;
        const y = inScrolled.y;
        const direction = y < AUTOSCROLL_EDGE ? -1 : y > scrolled.get_height() - AUTOSCROLL_EDGE ? 1 : 0;
        if (direction === 0) {
            this._stopAutoscroll();
            return;
        }
        this._autoscrollDirection = direction;
        if (this._autoscrollId) return;
        this._autoscrollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            const adjustment = scrolled.get_vadjustment();
            const old = adjustment.get_value();
            adjustment.set_value(old + this._autoscrollDirection * AUTOSCROLL_STEP);
            const moved = adjustment.get_value() - old;
            if (!this._drag?.active || moved === 0) {
                this._autoscrollId = 0;
                return GLib.SOURCE_REMOVE;
            }
            // The content moved under the resting pointer (no motion event comes for that).
            this._drag.pointerY += moved;
            this._layoutDrag();
            return GLib.SOURCE_CONTINUE;
        });
    }
    _stopAutoscroll() {
        if (this._autoscrollId) GLib.source_remove(this._autoscrollId);
        this._autoscrollId = 0;
    }

    openEditWindow(row) {
        if (this._channels === null || this._channels === undefined) {
            console.error(`${Constants.LOG_PREFIX_PREPS} ${Constants.LOG_FAILED_TO_LOAD_JSON}`);
            return;
        }

        let id = null;
        if (row !== null) id = row.name;

        let channelInfo = null;
        if (id !== null) {
            channelInfo = this.getChannelInfoById(id);
            if (channelInfo === null) console.warn(`${Constants.LOG_FAILED_TO_FIND_CHANNEL} ${Constants.LOG_PREFIX_PREPS}:[${id}]`);
        }

        let dialog = new Adw.Dialog();
        //dialog.set_content_height(300);
        //dialog.set_content_width(400);
        dialog.set_title(channelInfo === null ? _("Add a New Channel") : _("Edit Channel"));
        dialog.set_presentation_mode(Adw.ADW_DIALOG_BOTTOM_SHEET);
        dialog.set_can_close(true);

        let dlgContentBox = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 10,
        });
        let headerBar = new Adw.HeaderBar();
        dlgContentBox.append(headerBar);

        ////////////////////////////////////////
        //First Row
        let firstRowContent = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 5,
        });
        let linkLabel = new Gtk.Label({
            label: _("Channel URL:"),
            xalign: 0,
        });
        linkLabel.set_width_chars(15);
        this.uriEntry = new Gtk.Entry({
            buffer: new Gtk.EntryBuffer(),
            hexpand: true,
        });

        firstRowContent.append(linkLabel);
        firstRowContent.append(this.uriEntry);

        this.uriEntry.set_width_chars(35);
        firstRowContent.set_margin_start(20);
        firstRowContent.set_margin_end(20);
        dlgContentBox.append(firstRowContent);
        ////////////////////////////////////////

        //Second Row
        let secondRowContent = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 5,
        });
        let nameLabel = new Gtk.Label({
            label: _("Channel Name:"),
            xalign: 0,
        });
        nameLabel.set_width_chars(15);

        this.nameEntry = new Gtk.Entry({
            buffer: new Gtk.EntryBuffer(),
            hexpand: true,
        });

        let getNameButton = new Gtk.Button({ label: _("Fetch from url") });
        getNameButton.connect("clicked", () => {
            let newUri = this.uriEntry.get_buffer().text;
            if (!Utils.isEmptyString(newUri)) {
                this.loadingSpinner.start();
                YtdlpHandler.getFullChannelJson(id, newUri, this);
            }
        });

        secondRowContent.append(nameLabel);
        secondRowContent.append(this.nameEntry);
        secondRowContent.append(getNameButton);
        secondRowContent.set_margin_start(20);
        secondRowContent.set_margin_end(20);
        dlgContentBox.append(secondRowContent);
        ////////////////////////////////////////

        //Third Row
        let thirdRowContent = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 5,
        });
        this.ytdlpCheck = new Gtk.CheckButton({ label: _("Use yt-dlp") });
        this.ytdlpCheck.set_active(true);
        let saveChannelButton = new Gtk.Button({
            label: channelInfo === null ? _("Add") : _("Update"),
            halign: Gtk.Align.END,
            hexpand: false,
        });
        saveChannelButton.connect("clicked", () => {
            //Get Info from UI
            let uri = this.uriEntry.get_buffer().text;
            let useYtdlp = this.ytdlpCheck.get_active();
            let name = this.nameEntry.get_buffer().text;

            if (Utils.isEmptyString(uri.trim())) return; //Nothing to save without a URL

            //Encode special characters
            let encodedUri = Utils.processSpecialCharacters(uri, true);
            let encodedName = Utils.processSpecialCharacters(name, true);

            //Save Info
            if (channelInfo !== null) { //Update channel
                this.updateChannelInfo(
                    row,
                    channelInfo.id,
                    encodedName,
                    encodedUri,
                    useYtdlp,
                );
            }
            else if (!this.channelExists(encodedUri))  //New channel, new Uri
                this.addChannelInfo(Utils.uuidv4(), encodedName, encodedUri, useYtdlp);

            dialog.close();
        });

        thirdRowContent.set_margin_start(20);
        thirdRowContent.set_margin_end(20);
        thirdRowContent.set_homogeneous(true);
        thirdRowContent.append(this.ytdlpCheck);
        thirdRowContent.append(saveChannelButton);
        dlgContentBox.append(thirdRowContent);
        ////////////////////////////////////////

        //Fourth Row
        this.fourthRowContent = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 5,
        });
        this.loadingSpinner = new Gtk.Spinner();
        this.fourthRowContent.append(this.loadingSpinner);
        this.fourthRowContent.set_homogeneous(true);
        dlgContentBox.append(this.fourthRowContent);
        ////////////////////////////////////////

        if (channelInfo !== null) {
            this.ytdlpCheck.set_active(channelInfo.getUseYtdlp());

            //Load decoded uri from file into UI
            let decodedUri = Utils.processSpecialCharacters(
                channelInfo.getUri(),
                false,
            );
            this.uriEntry.get_buffer().text = decodedUri;

            //Load decoded name from file into UI
            let decodedName = Utils.processSpecialCharacters(
                channelInfo.getName(),
                false,
            );
            this.nameEntry.get_buffer().text = decodedName;
        }
        dlgContentBox.set_margin_top(10);
        dlgContentBox.set_margin_bottom(30);
        dialog.set_child(dlgContentBox);
        dialog.present(this._window);
    }
    onFullChannelJsonReceived(id, channelData, error) {
        this.loadingSpinner?.stop();
        if (channelData === null) {
            console.warn(`${Constants.LOG_PREFIX_YOUTUBE_HANDLER} ${Constants.LOG_ERROR_GET_FULL_JSON}:[${error}]`);
            return;
        }
        let title = "";
        if (channelData.playlist_count >= 1) title = channelData.title; //Ytdlp behaviour
        else title = channelData.fulltitle;
        this.nameEntry.get_buffer().text = title ?? "";
    }

    getChannelInfoById(id) {
        let channelInfo = null;
        for (let index = 0; index < this._channels.length; ++index) {
            let channelData = this._channels[index];
            if (channelData.id === id) {
                channelInfo = new Channels.ChannelInfo(
                    channelData.id,
                    channelData.name,
                    channelData.uri,
                    channelData.order,
                    channelData.useYtdlp,
                    false
                );
                break;
            }
        }
        return channelInfo;
    }
    updateChannelInfo(row, id, name, uri, useYtdlp) {
        for (let index = 0; index < this._channels.length; ++index) {
            let channelData = this._channels[index];
            if (channelData.id === id) {
                this._channels[index].name = name;
                this._channels[index].uri = uri;
                this._channels[index].useYtdlp = useYtdlp;
                this.writeChannels();
                row.name = id;
                row.title = name;
                return;
            }
        }
    }

    addChannelInfo(newId, newName, newUri, newUseYtdlp) {
        if (!this._channels) return; //Channels not loaded (yet)
        let newOrder = this._channels.length + 1;
        const newChannel = {
            id: newId,
            name: newName,
            order: newOrder,
            useYtdlp: newUseYtdlp,
            uri: newUri,
        };
        this._channels.push(newChannel);
        this.writeChannels();
        let channelInfo = new Channels.ChannelInfo(
            newId,
            newName,
            newUri,
            newOrder,
            newUseYtdlp,
            false
        );
        this.fillChannelRow(channelInfo);
    }
    channelExists(encodedUri) {
        if (!this._channels) return false;
        for (let index = 0; index < this._channels.length; ++index) {
            if (this._channels[index].uri === encodedUri) return true;
        }
        return false;
    }

}