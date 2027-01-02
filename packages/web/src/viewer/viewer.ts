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
    type ShapeMeshData,
    ShapeNode,
    UnitSetup,
    type XYZ,
} from "@draftworks/core";
import { beamOf, type HostChannel } from "../civilSite";
import type { HostMode } from "../startupParams";
import { AreaPanel } from "./areaPanel";
import { ChipBar, ToolSheet } from "./chips";
import { button, el } from "./dom";
import { MeasureTools } from "./measureTools";
import type { Overlay } from "./overlay";
import { Tracer, type TraceShape } from "./tracer";
import { useViewerCss } from "./viewerStyle";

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
    smoothTouch?: boolean;
}

/** ThreeView's switch, the same way. */
interface TouchSwitch {
    touchMode?: boolean;
}

export interface ViewerOptions {
    /** Opened by CivilSite: its Centre button, and the fast touch screen. */
    civilSite?: boolean;
    /** Ask the drawing's scale before an area is picked - see AreaPanel. */
    askScale?: boolean;
}

/** What a tool asks `Viewer.trace` for. */
export interface TraceRequest {
    shape: TraceShape;
    color: number;
    tip: I18nKeys;
    /** Any tap counts, snapped or not - see TracerOptions.free. */
    free?: boolean;
    /** More points to snap to - see TracerOptions.snapPoints. */
    snapPoints?: readonly XYZ[];
    preview?: (point: XYZ | undefined) => ShapeMeshData[];
    /** The live value shown over the tip, e.g. the area so far. */
    value?: (points: readonly XYZ[]) => string;
    /** More buttons for the bar, before Cancel. */
    extra?: (tracer: Tracer) => HTMLButtonElement[];
}

/** One answer `Viewer.ask` offers. */
export interface Choice<T> {
    label: I18nKeys;
    /** What fills the label's {0}, {1}. */
    args?: string[];
    /** Undefined keeps the question open: what was typed is not usable yet. */
    answer: () => T | undefined;
    className?: string;
}

export interface Traced {
    points: XYZ[];
    /** Where the last tap was, in view pixels: what it was aimed at. */
    screen?: { x: number; y: number };
}

/**
 * The phone viewer: DraftWorks opened on a phone, or by CivilSite with `mode=view` or
 * `mode=pick` / `mode=bbs`. The drawing fills the screen, one finger pans, and four chips along the
 * bottom hold what a site engineer needs:
 *
 * - **Measure**: AutoCAD's dimensions - Linear, Aligned, Object, Radius - and a
 *   polyline's length (see measureTools.ts).
 * - **View**: Fit and Pan.
 * - **Area**: AutoCAD's AREA, a running total of added and subtracted areas; in pick
 *   mode it is sent to CivilSite (see areaPanel.ts).
 * - **Open**: another drawing. Not where CivilSite wants an area from the one it gave.
 *
 * Inside CivilSite a Centre button is always there too, also while corners are tapped.
 *
 * Nothing it draws is saved into the drawing.
 */
export class Viewer {
    private busyDepth = 0;
    /** The running tool only asks something: one finger still moves the drawing. */
    private panWhileBusy = false;
    private readonly chips: ChipBar;
    private readonly sheet = new ToolSheet();
    private bottom: HTMLElement | undefined;
    private result: Overlay | undefined;
    private readonly measure: MeasureTools;
    readonly area: AreaPanel;
    private savedSnap: TouchSnap | undefined;

    constructor(
        readonly app: IApplication,
        readonly mode: HostMode,
        channel: HostChannel | undefined,
        /** Picks another drawing: the Open chip. */
        open?: () => void,
        readonly options: ViewerOptions = {},
    ) {
        document.documentElement.classList.add("dw-viewer");
        useViewerCss();

        this.measure = new MeasureTools(this);
        this.area = new AreaPanel(this, mode !== "view", channel);
        this.chips = new ChipBar([
            { label: "phone.chip.measure", onTap: this.openMeasure },
            { label: "phone.chip.view", onTap: this.openView },
            { label: "phone.chip.area", onTap: this.toggleArea, primary: mode !== "view" },
            ...(open ? [{ label: "phone.chip.open" as I18nKeys, onTap: open }] : []),
        ]);

        if (options.civilSite) document.body.append(this.centreButton());

        PubSub.default.sub("activeViewChanged", this.applyNavigation);
        this.applyNavigation(app.activeView);
    }

    /**
     * Call after a drawing opens: it comes in a new view. That view was fitted before
     * it knew its size (the resize is debounced), which on a tall phone screen leaves
     * the sides cut off - so fit again once the size has settled. Whatever was measured
     * belonged to the drawing before, so it goes.
     */
    refresh() {
        this.clearResult();
        this.area.reset();
        this.applyNavigation(this.app.activeView);
        setTimeout(() => this.showMain(), 250);
        this.area.start();
    }

    get view(): IView | undefined {
        return this.app.activeView;
    }

    get busy() {
        return this.busyDepth > 0;
    }

    // ------------------------------------------------------------ chips

    private readonly openMeasure = () => {
        this.area.expand(false);
        this.sheet.open("phone.chip.measure", this.measure.tools());
    };

    private readonly openView = () => {
        this.area.expand(false);
        this.sheet.open("phone.chip.view", [
            { label: "civilsite.fit", hint: "phone.view.fit.hint", run: this.fit },
            { label: "phone.view.pan", hint: "phone.view.pan.hint", run: this.pan },
        ]);
    };

    private readonly toggleArea = () => {
        this.sheet.close();
        this.clearResult();
        this.area.expand(!this.area.expanded);
    };

    // ------------------------------------------------------------ navigation

    /**
     * One finger pans while nothing is running. While a tool runs, one finger picks and
     * two fingers move the view. Idle taps select nothing: there is nothing to edit.
     */
    private readonly applyNavigation = (view: IView | undefined) => {
        const visual = view?.document.visual;
        if (!visual) return;
        const handler = visual.viewHandler as PanSwitch;
        handler.panMode = !this.busy || this.panWhileBusy;
        if (this.options.civilSite) {
            handler.smoothTouch = true;
            (view as TouchSwitch).touchMode = true;
        }
        visual.defaultEventHandler.isEnabled = false;
    };

    /** The Fit button. Already fitted, it takes in the sheets that lie far away too. */
    private readonly fit = () => {
        const camera = this.view?.cameraController;
        if (!camera) return;
        const before = camera.shown;
        this.showMain();
        const { x, y, height } = camera.shown;
        if (x === before.x && y === before.y && height === before.height) camera.fitContent();
        this.view?.update();
    };

    private showMain() {
        const camera = this.view?.cameraController;
        if (this.options.civilSite) camera?.centre();
        else camera?.fitContent("main");
        this.view?.update();
    }

    /** Brings the whole drawing back to the middle. Corners already tapped stay. */
    private centreButton(): HTMLButtonElement {
        const centre = button("civilsite.centre", () => this.showMain(), "dw-centre");
        centre.prepend(el("span", { className: "dw-centre-icon" }));
        return centre;
    }

    /** Panning is what one finger already does; this says so, until Done. */
    private readonly pan = () => {
        this.clearResult();
        this.showBar(
            I18n.translate("phone.tip.pan"),
            "",
            true,
            button("phone.done", () => this.hideBar(), "dw-primary"),
        );
    };

    // ------------------------------------------------------------ busy

    /**
     * Runs a tool: chips and the area panel step aside, taps pick rather than pan, and
     * snapping is set for a finger. Nests, so a tool made of several traces stays busy
     * between them. With `pan` one finger goes on moving the drawing: the tool only asks
     * something, and the answer may be written somewhere on it.
     */
    async run<T>(tool: () => Promise<T>, pan = false): Promise<T> {
        if (!this.busy) this.panWhileBusy = pan;
        this.begin();
        try {
            return await tool();
        } finally {
            this.end();
        }
    }

    private begin() {
        if (this.busyDepth++ > 0) return;
        this.useTouchSnap();
        this.sheet.close();
        this.chips.setHidden(true);
        this.area.setHidden(true);
        this.applyNavigation(this.view);
    }

    private end() {
        if (--this.busyDepth > 0) return;
        this.restoreSnap();
        this.chips.setHidden(false);
        this.area.setHidden(false);
        this.applyNavigation(this.view);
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

    // ------------------------------------------------------------ bottom bar

    /**
     * The bar over the chips: a tool's tip and buttons while it runs, or a result. A
     * result (`aboveChips`) sits over the chips, which stay usable.
     */
    showBar(text: string, tip: string, aboveChips: boolean, ...buttons: HTMLButtonElement[]) {
        this.hideBar();
        this.bottom = el(
            "div",
            { className: `dw-bar dw-bottom${aboveChips ? " dw-above" : ""}` },
            el("div", { className: "dw-text", textContent: text }),
            ...(tip ? [el("div", { className: "dw-tip", textContent: tip })] : []),
            ...buttons,
        );
        document.body.append(this.bottom);
    }

    /**
     * Asks a question in the bar and waits for the answer. With an `input` the bar goes to
     * the top of the screen, where the phone's keyboard cannot cover it.
     */
    ask<T>(text: string, tip: string, choices: readonly Choice<T>[], input?: HTMLInputElement): Promise<T> {
        return new Promise((resolve) => {
            const choose = (choice: Choice<T>) => {
                const answer = choice.answer();
                if (answer === undefined) return;
                this.hideBar();
                resolve(answer);
            };
            const buttons = choices.map((c) => {
                const b = button(c.label, () => choose(c), c.className);
                if (c.args) b.textContent = I18n.translate(c.label, ...c.args);
                return b;
            });
            this.showBar(text, tip, false, ...buttons);
            this.bottom?.classList.add("dw-ask");
            if (!input) return;
            this.bottom?.classList.add("dw-top");
            this.bottom?.insertBefore(input, buttons[0] ?? null);
            input.onkeydown = (e) => {
                // Not the editor's shortcuts.
                e.stopPropagation();
                if (e.key === "Enter" && choices[0]) choose(choices[0]);
            };
        });
    }

    hideBar() {
        this.bottom?.remove();
        this.bottom = undefined;
    }

    /** Keeps a finished measurement on screen - its overlay and value - until Clear. */
    showResult(overlay: Overlay, text: string) {
        this.clearResult();
        this.result = overlay;
        this.showBar(
            text,
            "",
            true,
            button("civilsite.clear", () => this.clearResult()),
        );
    }

    clearResult() {
        this.result?.clear();
        this.result = undefined;
        this.hideBar();
    }

    // ------------------------------------------------------------ tracing

    /**
     * Runs the tracer with the bar showing the live value and Undo point / Close /
     * Cancel. Returns the points, or undefined if cancelled.
     */
    async trace(request: TraceRequest): Promise<Traced | undefined> {
        const view = this.view;
        if (!view) return undefined;
        this.clearResult();
        return this.run(async () => {
            const { shape } = request;
            const tracer: Tracer = new Tracer(view, {
                shape,
                color: request.color,
                tip: request.tip,
                free: request.free,
                snapPoints: request.snapPoints,
                preview: request.preview,
                onChange: () => render(),
            });
            const render = () => {
                const n = tracer.points.length;
                const buttons: HTMLButtonElement[] = [];
                if (shape !== "point") {
                    const undo = button("civilsite.undoPoint", () => tracer.undo());
                    undo.disabled = n === 0;
                    buttons.push(undo);
                }
                if (shape === "polygon" || shape === "path") {
                    const close = button(
                        shape === "polygon" ? "civilsite.close" : "phone.done",
                        () => tracer.close(),
                        "dw-primary",
                    );
                    close.disabled = !tracer.canClose;
                    buttons.push(close);
                }
                buttons.push(...(request.extra?.(tracer) ?? []));
                buttons.push(button("civilsite.cancel", () => tracer.cancel(), "dw-danger"));
                const tip: I18nKeys =
                    shape === "line"
                        ? n === 0
                            ? "civilsite.tip.point1"
                            : "civilsite.tip.point2"
                        : request.tip;
                if (request.value) {
                    this.showBar(request.value(tracer.points), I18n.translate(tip), false, ...buttons);
                } else {
                    this.showBar(I18n.translate(tip), "", false, ...buttons);
                }
            };
            render();
            try {
                const points = await tracer.run();
                return points ? { points, screen: tracer.screen } : undefined;
            } finally {
                this.hideBar();
            }
        });
    }

    /** Tap one line; its length and ends. Undefined if cancelled or not a line. */
    async pickBeam(): Promise<{ lengthMm: number; ends: [XYZ, XYZ] } | undefined> {
        const view = this.view;
        if (!view) return undefined;
        this.clearResult();
        return this.run(async () => {
            const controller = new AsyncController();
            this.showBar(
                I18n.translate("civilsite.tip.beam"),
                "",
                false,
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
            }
        });
    }
}
