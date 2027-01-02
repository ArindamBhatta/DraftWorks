import {
    AsyncController,
    Dimensions,
    I18n,
    type I18nKeys,
    type IEventHandler,
    type IView,
    MeshDataUtils,
    type PointSnapData,
    PointStep,
    PubSub,
    type ShapeMeshData,
    screenDistance,
    type XYZ,
} from "@draftworks/core";
import { Magnifier } from "./magnifier";
import { aroundOrder } from "./measure";
import { Overlay, outlineMesh } from "./overlay";

/** A tap this close (screen px) to the first corner closes the shape. */
const CLOSE_PX = 24;

/**
 * - `polygon`: corners until closed.
 * - `path`: points along an open path until Done.
 * - `line`: two points, for a distance.
 * - `point`: one tap - to pick an object, or to place a dimension line.
 */
export type TraceShape = "polygon" | "path" | "line" | "point";

export interface TracerOptions {
    shape: TraceShape;
    color: number;
    tip: I18nKeys;
    /**
     * Any tap counts, not only one that snaps to a line end or crossing: for placing a
     * dimension line, or tapping inside a room. It still snaps when there is a corner.
     */
    free?: boolean;
    /** More points to snap to, e.g. the ends of dimensions, which have no edges to catch. */
    snapPoints?: readonly XYZ[];
    /** Replaces the rubber band: what to draw while the finger moves. */
    preview?: (point: XYZ | undefined) => ShapeMeshData[];
    /** Called after every added or removed point. */
    onChange?: (points: readonly XYZ[]) => void;
}

/**
 * Tap points one by one. Each tap snaps to a line end, a crossing or a corner through
 * the same PointStep the drawing commands use; a tap that snaps to nothing is refused,
 * unless the tool is `free` (placing a dimension line, tapping inside a room). Nothing is
 * added to the drawing: the
 * outline is an overlay, cleared when the tracer ends - the caller draws the result.
 *
 * While it runs, one finger places points and two fingers move the view. A gesture
 * that used two fingers never places a point, even though its first finger lifts.
 */
export class Tracer {
    readonly points: XYZ[] = [];
    private readonly overlay: Overlay;
    private readonly magnifier: Magnifier;
    private controller: AsyncController | undefined;
    private request: "undo" | "close" | "cancel" | undefined;
    private readonly pointers = new Set<number>();
    private multiTouch = false;
    /** The picking that stands still for a two-finger move - see beforeMove. */
    private paused: IEventHandler | undefined;
    /** Where the finger (or mouse) last was, in view pixels: what a tap was aimed at. */
    screen: { x: number; y: number } | undefined;

    constructor(
        readonly view: IView,
        readonly options: TracerOptions,
    ) {
        this.overlay = new Overlay(view.document);
        this.magnifier = new Magnifier(view);
    }

    /** Close a polygon (3 corners or more), or finish a path (2 points or more). */
    get canClose() {
        if (this.options.shape === "path") return this.points.length >= 2;
        return this.options.shape === "polygon" && this.points.length >= 3;
    }

    undo() {
        if (this.points.length === 0) return;
        this.stop("undo");
    }

    close() {
        if (!this.canClose) {
            PubSub.default.pub("showToast", "toast.civilsite.needThreeCorners");
            return;
        }
        if (!this.outline()) return;
        this.stop("close");
    }

    /**
     * The corners in order round the area, or the points of a path as they are. Undefined,
     * and says so, if the lines cross in a way only the engineer can sort out.
     */
    private outline(): XYZ[] | undefined {
        if (this.options.shape !== "polygon") return [...this.points];
        const order = aroundOrder(this.points.map((p) => [p.x, p.y]));
        if (!order) PubSub.default.pub("showToast", "toast.civilsite.linesCross");
        return order?.map((i) => this.points[i]);
    }

    cancel() {
        this.stop("cancel");
    }

    private stop(request: "undo" | "close" | "cancel") {
        this.request = request;
        this.controller?.cancel();
    }

    /** The points, or undefined if the engineer cancelled. */
    async run(): Promise<XYZ[] | undefined> {
        const target = this.view.dom;
        target?.addEventListener("pointerdown", this.onDown, true);
        target?.addEventListener("pointermove", this.beforeMove, true);
        window.addEventListener("pointermove", this.onMove);
        window.addEventListener("pointerup", this.onUp);
        window.addEventListener("pointercancel", this.onUp);
        try {
            return await this.loop();
        } finally {
            target?.removeEventListener("pointerdown", this.onDown, true);
            target?.removeEventListener("pointermove", this.beforeMove, true);
            this.snapAgain();
            window.removeEventListener("pointermove", this.onMove);
            window.removeEventListener("pointerup", this.onUp);
            window.removeEventListener("pointercancel", this.onUp);
            this.magnifier.dispose();
            this.overlay.clear();
        }
    }

    private async loop(): Promise<XYZ[] | undefined> {
        const shape = this.options.shape;
        const wanted = shape === "line" ? 2 : shape === "point" ? 1 : Number.POSITIVE_INFINITY;
        while (true) {
            this.request = undefined;
            this.multiTouch = this.pointers.size > 1;
            this.controller = new AsyncController();
            const step = new PointStep(this.options.tip, this.stepData, true);
            const result = await step.execute(this.view.document, this.controller);
            this.controller.dispose();
            this.controller = undefined;
            this.magnifier.snap = undefined;

            const request = this.request;
            if (request === "undo") {
                this.points.pop();
                this.changed();
                continue;
            }
            if (request === "close") return this.outline();
            // Cancel, or ESC on a keyboard.
            if (request === "cancel" || !result?.point) return undefined;
            if (this.multiTouch) continue;
            // Only a point on the drawing counts. A tap that caught no line end or
            // crossing would put a corner wherever the fingertip happened to be, and the
            // area would be quietly wrong.
            if (result.shapes.length === 0 && result.type !== "feature" && !this.options.free) {
                PubSub.default.pub("showToast", "toast.civilsite.noCorner");
                continue;
            }

            const point = result.point;
            // Snap points skip the validator below.
            if (this.isLast(point)) {
                PubSub.default.pub("showToast", "toast.civilsite.samePoint");
                continue;
            }
            if (shape === "polygon" && this.canClose && this.nearFirst(point)) {
                const outline = this.outline();
                if (outline) return outline;
                continue;
            }
            this.points.push(point);
            this.changed();
            if (this.points.length >= wanted) return [...this.points];
        }
    }

    private nearFirst(point: XYZ) {
        const xy = this.view.worldToScreen(point);
        return screenDistance(this.view, xy.x, xy.y, this.points[0]) < CLOSE_PX;
    }

    private isLast(point: XYZ) {
        const last = this.points.at(-1);
        return last !== undefined && last.distanceTo(point) <= 1e-9;
    }

    private changed() {
        this.overlay.show(this.points, false, this.options.color);
        this.options.onChange?.(this.points);
    }

    private readonly stepData = (): PointSnapData => ({
        dimension: Dimensions.D1D2D3,
        validator: (point) => !this.isLast(point),
        featurePoints: this.options.snapPoints?.map((point) => ({
            point,
            prompt: I18n.translate("snap.end"),
        })),
        preview: (point) => this.preview(point),
    });

    /** The rubber band: last corner to the finger, and on to the first corner. */
    private preview(point: XYZ | undefined): ShapeMeshData[] {
        this.magnifier.snap = point;
        if (this.options.preview) return this.options.preview(point);
        if (!point || this.points.length === 0) return [];
        const color = this.options.color;
        const meshes: ShapeMeshData[] = [outlineMesh([this.points.at(-1)!, point], false, color, "dash", 2)];
        if (this.options.shape === "polygon" && this.points.length >= 2) {
            meshes.push(MeshDataUtils.createEdgeMesh(point, this.points[0], color, "dot"));
        }
        return meshes;
    }

    private aim(event: PointerEvent) {
        const rect = this.view.dom?.getBoundingClientRect();
        if (rect) this.screen = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }

    private readonly onDown = (event: PointerEvent) => {
        this.aim(event);
        if (event.pointerType === "mouse") return;
        this.pointers.add(event.pointerId);
        if (this.pointers.size > 1) {
            this.multiTouch = true;
            this.magnifier.finger = undefined;
        } else {
            // A new touch: a pinch before it that picked nothing must not eat this tap.
            this.multiTouch = false;
            this.magnifier.finger = { x: event.clientX, y: event.clientY };
        }
    };

    /**
     * Two fingers move the view and pick nothing, so nothing is looked for under them: in a
     * big drawing that takes longer than drawing it. Only for this one event - see onMove.
     */
    private readonly beforeMove = (event: PointerEvent) => {
        if (!this.pointers.has(event.pointerId) || this.pointers.size < 2) return;
        const { eventHandler } = this.view.document.visual;
        if (!eventHandler.isEnabled) return;
        eventHandler.isEnabled = false;
        this.paused = eventHandler;
    };

    private snapAgain() {
        if (this.paused) this.paused.isEnabled = true;
        this.paused = undefined;
    }

    private readonly onMove = (event: PointerEvent) => {
        this.snapAgain();
        if (event.pointerType === "mouse") this.aim(event);
        if (!this.pointers.has(event.pointerId) || this.pointers.size > 1) return;
        this.aim(event);
        this.magnifier.finger = { x: event.clientX, y: event.clientY };
    };

    private readonly onUp = (event: PointerEvent) => {
        if (!this.pointers.delete(event.pointerId)) return;
        this.magnifier.finger = undefined;
    };
}
