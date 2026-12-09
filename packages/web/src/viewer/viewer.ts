import {
    AsyncController,
    Config,
    I18n,
    type I18nKeys,
    type IApplication,
    type IView,
    ObjectSnapTypes,
    ObjectSnapTypeUtils,
    PubSub,
    ShapeNode,
    UnitSetup,
    type XYZ,
} from "@draftworks/core";
import { beamOf, type HostChannel } from "../civilSite";
import type { HostMode } from "../startupParams";
import { button, el, swatch } from "./dom";
import { formatArea, formatDistance } from "./measure";
import { Overlay, OverlayColors } from "./overlay";
import { PickPanel } from "./pickPanel";
import { Tracer } from "./tracer";
import { pickedDistanceMm, tracedAreaMm2 } from "./units";
import { viewerCss } from "./viewerStyle";

/**
 * Snap while a viewer tool runs. A fingertip is far less exact than a mouse, so the
 * pickbox is the largest allowed. A line is found within about 13 px of the finger
 * (three.js halves the raycast threshold for wide lines, so half the pickbox does not
 * reach as far as it reads), and its corners then pull from much further. Only line
 * ends and crossings count: a slab is traced by its corners, and a "nearest point on
 * the line" a little closer than the corner would otherwise win and put it mid-edge.
 */
const TOUCH_SNAP = {
    pickboxSize: 50,
    snapType: ObjectSnapTypeUtils.combine(ObjectSnapTypes.endPoint, ObjectSnapTypes.intersection),
    enableSnap: true,
    enableSnapTracking: false,
    enableGridSnap: false,
};
type TouchSnap = { -readonly [K in keyof typeof TOUCH_SNAP]: Config[K] };

/** ThreeViewHandler's switch, seen from here without depending on the renderer. */
interface PanSwitch {
    panMode?: boolean;
}

/**
 * The phone viewer CivilSite opens with `mode=view` or `mode=pick`: the drawing fills
 * the screen, one finger pans, and a short toolbar holds the few things a site engineer
 * needs. Nothing it does is saved into the drawing.
 */
export class Viewer {
    private busy = false;
    private readonly toolButtons: HTMLButtonElement[] = [];
    private readonly backgroundButton: HTMLButtonElement;
    private bottom: HTMLElement | undefined;
    private popup: HTMLElement | undefined;
    private result: Overlay | undefined;
    private readonly pick: PickPanel | undefined;
    private savedSnap: TouchSnap | undefined;

    constructor(
        readonly app: IApplication,
        mode: HostMode,
        channel: HostChannel | undefined,
    ) {
        document.documentElement.classList.add("dw-viewer");
        document.head.append(el("style", { textContent: viewerCss }));

        this.backgroundButton = button("civilsite.background.white", this.toggleBackground);
        const measureDistance = button("civilsite.distance", () => void this.measureDistance());
        const measureArea = button("civilsite.area", () => void this.measureArea());
        this.toolButtons.push(measureDistance, measureArea);
        document.body.append(
            el(
                "div",
                { className: "dw-bar dw-toolbar" },
                button("civilsite.fit", this.fit),
                button("civilsite.layers", this.toggleLayers),
                this.backgroundButton,
                measureDistance,
                measureArea,
            ),
        );
        this.showBackground();

        PubSub.default.sub("activeViewChanged", this.applyNavigation);
        this.applyNavigation(app.activeView);
        if (mode === "pick") this.pick = new PickPanel(this, channel);
    }

    /**
     * Call after the drawing opens: it comes in a new view. That view was fitted before
     * it knew its size (the resize is debounced), which on a tall phone screen leaves
     * the sides cut off - so fit again once the size has settled.
     */
    refresh() {
        this.applyNavigation(this.app.activeView);
        setTimeout(this.fit, 250);
    }

    get view(): IView | undefined {
        return this.app.activeView;
    }

    /**
     * One finger pans while nothing is running. While a tool runs, one finger picks and
     * two fingers move the view. Idle taps select nothing: there is nothing to edit.
     */
    private readonly applyNavigation = (view: IView | undefined) => {
        const visual = view?.document.visual;
        if (!visual) return;
        (visual.viewHandler as PanSwitch).panMode = !this.busy;
        visual.defaultEventHandler.isEnabled = false;
    };

    private setBusy(busy: boolean) {
        if (busy === this.busy) return;
        this.busy = busy;
        if (busy) this.useTouchSnap();
        else this.restoreSnap();
        this.closePopup();
        for (const b of this.toolButtons) b.disabled = busy;
        this.applyNavigation(this.view);
        this.pick?.setHidden(busy);
    }

    /** Swaps in TOUCH_SNAP, keeping the editor's own settings to put back. */
    private useTouchSnap() {
        const config = Config.instance;
        this.savedSnap = {
            pickboxSize: config.pickboxSize,
            snapType: config.snapType,
            enableSnap: config.enableSnap,
            enableSnapTracking: config.enableSnapTracking,
            enableGridSnap: config.enableGridSnap,
        };
        Object.assign(config, TOUCH_SNAP);
    }

    private restoreSnap() {
        if (this.savedSnap) Object.assign(Config.instance, this.savedSnap);
        this.savedSnap = undefined;
    }

    private readonly fit = () => {
        const view = this.view;
        if (!view) return;
        view.cameraController.fitContent();
        view.update();
    };

    // ------------------------------------------------------------ background

    private readonly toggleBackground = () => {
        Config.instance.themeMode = this.isWhite() ? "dark" : "light";
        this.showBackground();
        this.view?.update();
    };

    private isWhite() {
        return document.documentElement.getAttribute("theme") === "light";
    }

    private showBackground() {
        const key: I18nKeys = this.isWhite() ? "civilsite.background.white" : "civilsite.background.black";
        this.backgroundButton.textContent = I18n.translate(key);
        this.backgroundButton.title = I18n.translate("civilsite.background");
    }

    // ------------------------------------------------------------ layers

    private readonly toggleLayers = () => {
        if (this.popup) {
            this.closePopup();
            return;
        }
        const manager = this.view?.document.modelManager;
        if (!manager) return;
        const list = el("div", { className: "dw-list" });
        const render = () => {
            list.replaceChildren();
            manager.layers.forEach((layer) => {
                const toggle = el("button", {
                    type: "button",
                    className: `dw-btn dw-x ${layer.visible ? "dw-on" : ""}`,
                    textContent: layer.visible ? "✓" : "",
                    title: I18n.translate("layer.toggleOn"),
                    onclick: () => {
                        layer.visible = !layer.visible;
                        render();
                    },
                });
                const color = `#${layer.color.toString(16).padStart(6, "0")}`;
                list.append(
                    el(
                        "div",
                        { className: "dw-row" },
                        el("span", { className: "dw-name" }, swatch(color), layer.name),
                        toggle,
                    ),
                );
            });
        };
        render();
        this.popup = el(
            "div",
            { className: "dw-popup" },
            el(
                "div",
                { className: "dw-panel-head" },
                el("span", { textContent: I18n.translate("civilsite.layers") }),
                button("civilsite.close", () => this.closePopup()),
            ),
            list,
        );
        document.body.append(this.popup);
    };

    private closePopup() {
        this.popup?.remove();
        this.popup = undefined;
    }

    // ------------------------------------------------------------ bottom bar

    private showBar(text: string, tip: string, ...buttons: HTMLButtonElement[]) {
        this.hideBar();
        this.bottom = el(
            "div",
            { className: "dw-bar dw-bottom" },
            el("div", { className: "dw-text", textContent: text }),
            ...(tip ? [el("div", { className: "dw-tip", textContent: tip })] : []),
            ...buttons,
        );
        document.body.append(this.bottom);
    }

    private hideBar() {
        this.bottom?.remove();
        this.bottom = undefined;
    }

    private showResult(view: IView, points: XYZ[], closed: boolean, text: string) {
        this.result = new Overlay(view.document);
        this.result.show(points, closed, OverlayColors.measure);
        this.showBar(
            text,
            "",
            button("civilsite.clear", () => this.clearResult()),
        );
    }

    private clearResult() {
        this.result?.clear();
        this.result = undefined;
        this.hideBar();
    }

    // ------------------------------------------------------------ tools

    /**
     * Runs the corner tracer with the bottom bar showing the live value and Undo point /
     * Close / Cancel. Returns the points, or undefined if cancelled.
     */
    async trace(shape: "polygon" | "line", color: number): Promise<XYZ[] | undefined> {
        const view = this.view;
        if (!view || this.busy) return undefined;
        this.clearResult();
        this.setBusy(true);
        const tracer: Tracer = new Tracer(view, {
            shape,
            color,
            tip: shape === "polygon" ? "civilsite.tip.corners" : "civilsite.tip.point1",
            onChange: () => render(),
        });
        const render = () => {
            const n = tracer.points.length;
            const undo = button("civilsite.undoPoint", () => tracer.undo());
            undo.disabled = n === 0;
            const cancel = button("civilsite.cancel", () => tracer.cancel(), "dw-danger");
            if (shape === "line") {
                const tip: I18nKeys = n === 0 ? "civilsite.tip.point1" : "civilsite.tip.point2";
                this.showBar(I18n.translate(tip), "", undo, cancel);
                return;
            }
            const close = button("civilsite.close", () => tracer.close(), "dw-primary");
            close.disabled = !tracer.canClose;
            const text =
                n >= 3
                    ? I18n.translate("civilsite.area{0}", formatArea(tracedAreaMm2(tracer.points)))
                    : I18n.translate("civilsite.area{0}", "–");
            this.showBar(text, I18n.translate("civilsite.tip.corners"), undo, close, cancel);
        };
        render();
        try {
            return await tracer.run();
        } finally {
            this.hideBar();
            this.setBusy(false);
        }
    }

    private async measureDistance() {
        const points = await this.trace("line", OverlayColors.measure);
        const view = this.view;
        if (!view || points?.length !== 2) return;
        const mm = pickedDistanceMm(points[0], points[1]);
        this.showResult(view, points, false, I18n.translate("civilsite.distance{0}", formatDistance(mm)));
    }

    private async measureArea() {
        const points = await this.trace("polygon", OverlayColors.measure);
        const view = this.view;
        if (!view || !points || points.length < 3) return;
        const text = I18n.translate("civilsite.area{0}", formatArea(tracedAreaMm2(points)));
        this.showResult(view, points, true, text);
    }

    /** Tap one line; its length and ends. Undefined if cancelled or not a line. */
    async pickBeam(): Promise<{ lengthMm: number; ends: [XYZ, XYZ] } | undefined> {
        const view = this.view;
        if (!view || this.busy) return undefined;
        this.clearResult();
        this.setBusy(true);
        const controller = new AsyncController();
        this.showBar(
            I18n.translate("civilsite.tip.beam"),
            "",
            button("civilsite.cancel", () => controller.cancel(), "dw-danger"),
        );
        try {
            const nodes = await view.document.picker.pickNode("civilsite.tip.beam", controller, {
                multi: false,
                showControl: false,
            });
            view.document.selection.clearSelection();
            if (controller.result?.status !== "success") return undefined;
            const node = nodes.find((n): n is ShapeNode => n instanceof ShapeNode && n.shape.isOk);
            const beam = node && beamOf(node.shape.value, UnitSetup.millimetresPerUnit());
            if (!beam) PubSub.default.pub("showToast", "toast.civilsite.notALine");
            return beam;
        } finally {
            controller.dispose();
            this.hideBar();
            this.setBusy(false);
        }
    }
}
