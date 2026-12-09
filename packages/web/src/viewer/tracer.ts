import {
    AsyncController,
    Dimensions,
    type I18nKeys,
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
import { Overlay, outlineMesh } from "./overlay";

/** A tap this close (screen px) to the first corner closes the shape. */
const CLOSE_PX = 24;

export interface TracerOptions {
    /** `polygon`: corners until closed. `line`: two points, for a distance. */
    shape: "polygon" | "line";
    color: number;
    tip: I18nKeys;
    /** Called after every added or removed point. */
    onChange?: (points: readonly XYZ[]) => void;
}

/**
 * Tap points one by one. Each tap snaps to a line end, a crossing or a corner through
 * the same PointStep the drawing commands use; a tap that snaps to nothing is refused. Nothing is added to the drawing: the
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

    constructor(
        readonly view: IView,
        readonly options: TracerOptions,
    ) {
        this.overlay = new Overlay(view.document);
        this.magnifier = new Magnifier(view);
    }

    get canClose() {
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
        this.stop("close");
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
        window.addEventListener("pointermove", this.onMove);
        window.addEventListener("pointerup", this.onUp);
        window.addEventListener("pointercancel", this.onUp);
        try {
            return await this.loop();
        } finally {
            target?.removeEventListener("pointerdown", this.onDown, true);
            window.removeEventListener("pointermove", this.onMove);
            window.removeEventListener("pointerup", this.onUp);
            window.removeEventListener("pointercancel", this.onUp);
            this.magnifier.dispose();
            this.overlay.clear();
        }
    }

    private async loop(): Promise<XYZ[] | undefined> {
        const wanted = this.options.shape === "line" ? 2 : Number.POSITIVE_INFINITY;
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
            if (request === "close") return [...this.points];
            // Cancel, or ESC on a keyboard.
            if (request === "cancel" || !result?.point) return undefined;
            if (this.multiTouch) continue;
            // Only a point on the drawing counts. A tap that caught no line end or
            // crossing would put a corner wherever the fingertip happened to be, and the
            // area would be quietly wrong.
            if (result.shapes.length === 0) {
                PubSub.default.pub("showToast", "toast.civilsite.noCorner");
                continue;
            }

            const point = result.point;
            if (this.canClose && this.nearFirst(point)) return [...this.points];
            this.points.push(point);
            this.changed();
            if (this.points.length >= wanted) return [...this.points];
        }
    }

    private nearFirst(point: XYZ) {
        const xy = this.view.worldToScreen(point);
        return screenDistance(this.view, xy.x, xy.y, this.points[0]) < CLOSE_PX;
    }

    private changed() {
        this.overlay.show(this.points, false, this.options.color);
        this.options.onChange?.(this.points);
    }

    private readonly stepData = (): PointSnapData => ({
        dimension: Dimensions.D1D2D3,
        validator: (point) => {
            const last = this.points.at(-1);
            return last === undefined || last.distanceTo(point) > 1e-9;
        },
        preview: (point) => this.preview(point),
    });

    /** The rubber band: last corner to the finger, and on to the first corner. */
    private preview(point: XYZ | undefined): ShapeMeshData[] {
        this.magnifier.snap = point;
        if (!point || this.points.length === 0) return [];
        const color = this.options.color;
        const meshes: ShapeMeshData[] = [outlineMesh([this.points.at(-1)!, point], false, color, "dash", 2)];
        if (this.options.shape === "polygon" && this.points.length >= 2) {
            meshes.push(MeshDataUtils.createEdgeMesh(point, this.points[0], color, "dot"));
        }
        return meshes;
    }

    private readonly onDown = (event: PointerEvent) => {
        if (event.pointerType === "mouse") return;
        this.pointers.add(event.pointerId);
        if (this.pointers.size > 1) {
            this.multiTouch = true;
            this.magnifier.finger = undefined;
        } else {
            this.magnifier.finger = { x: event.clientX, y: event.clientY };
        }
    };

    private readonly onMove = (event: PointerEvent) => {
        if (!this.pointers.has(event.pointerId) || this.pointers.size > 1) return;
        this.magnifier.finger = { x: event.clientX, y: event.clientY };
    };

    private readonly onUp = (event: PointerEvent) => {
        if (!this.pointers.delete(event.pointerId)) return;
        this.magnifier.finger = undefined;
    };
}
