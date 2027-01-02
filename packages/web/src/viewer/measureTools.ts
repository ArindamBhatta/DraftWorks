import {
    buildDimensionGeometry,
    DimensionSetup,
    type DimensionType,
    I18n,
    type IView,
    PubSub,
    type ShapeMeshData,
    UnitSetup,
    worldUnitsPerPixel,
    type XYZ,
} from "@draftworks/core";
import type { SheetTool } from "./chips";
import { button } from "./dom";
import { formatDistance, formatLength, pathLength } from "./measure";
import { type EdgeGeometry, edgeAt, outlineOf } from "./objects";
import { Overlay, OverlayColors, segmentsMesh } from "./overlay";
import type { Viewer } from "./viewer";

const COLOR = OverlayColors.measure;

/** How big a dimension's arrows are drawn, in screen pixels at the zoom it was placed at. */
const ARROW_PX = 14;

/** What a dimension measures, before the line is placed. */
interface Measured {
    type: DimensionType;
    start: XYZ;
    end: XYZ;
    radius?: number;
}

/**
 * The Measure chip: AutoCAD's dimension commands, drawn over the plan and never saved.
 *
 * - **Linear** (DIMLINEAR): two points, then where the line goes; which way that tap is
 *   from the points decides horizontal or vertical, as in AutoCAD.
 * - **Aligned** (DIMALIGNED): two points; the true distance.
 * - **Object** (DIM): tap a line, arc or circle. A line (or one segment of a polyline)
 *   gets an aligned dimension across its exact ends, an arc or circle a radius.
 * - **Radius** (DIMRADIUS): tap an arc or circle.
 * - **Polyline length**: tap a polyline for its whole length, or tap points along a wall.
 *
 * The dimension is laid out by the same buildDimensionGeometry the editor's DIM*
 * commands use, sized to the screen so its arrows read on a phone.
 */
export class MeasureTools {
    constructor(readonly viewer: Viewer) {}

    tools(): SheetTool[] {
        return [
            {
                label: "phone.dim.linear",
                hint: "phone.dim.linear.hint",
                run: () => void this.twoPoint("linear"),
            },
            {
                label: "phone.dim.aligned",
                hint: "phone.dim.aligned.hint",
                run: () => void this.twoPoint("aligned"),
            },
            { label: "phone.dim.object", hint: "phone.dim.object.hint", run: () => void this.object(false) },
            { label: "phone.dim.radius", hint: "phone.dim.radius.hint", run: () => void this.object(true) },
            { label: "phone.dim.pline", hint: "phone.dim.pline.hint", run: () => void this.polyline() },
        ];
    }

    /** Real mm per drawing unit: with the scale the engineer gave, as the area has it. */
    private get mm(): number {
        return UnitSetup.millimetresPerUnit() * this.viewer.area.factor;
    }

    private get view(): IView | undefined {
        return this.viewer.view;
    }

    private async twoPoint(type: "linear" | "aligned") {
        await this.viewer.run(async () => {
            const picked = await this.viewer.trace({
                shape: "line",
                color: COLOR,
                tip: "civilsite.tip.point1",
            });
            if (picked?.points.length !== 2) return;
            const [start, end] = picked.points;
            await this.place({ type, start, end }, [start, end]);
        });
    }

    private async object(radiusOnly: boolean) {
        await this.viewer.run(async () => {
            const edge = await this.tapEdge(radiusOnly ? "phone.tip.circle" : "phone.tip.object");
            if (!edge) return;
            if (edge.circle) {
                const { center, radius } = edge.circle;
                await this.place({ type: "radius", start: center, end: center, radius }, [
                    edge.start,
                    edge.end,
                ]);
                return;
            }
            if (radiusOnly) {
                PubSub.default.pub("showToast", "toast.civilsite.notCircle");
                return;
            }
            // One segment of a polyline is dimensioned; the whole polyline's length is
            // worth knowing too, so it comes along.
            const whole = edge.nodeEdges > 1 ? formatLength(edge.nodeLength * this.mm) : undefined;
            await this.place(
                { type: "aligned", start: edge.start, end: edge.end },
                [edge.start, edge.end],
                whole,
            );
        });
    }

    /** One tap; the edge under it, or a toast if there is none. */
    private async tapEdge(tip: "phone.tip.object" | "phone.tip.circle" | "phone.tip.pline") {
        const view = this.view;
        const tapped = await this.viewer.trace({ shape: "point", color: COLOR, tip, free: true });
        if (!view || !tapped?.screen) return undefined;
        const edge = edgeAt(view, tapped.screen.x, tapped.screen.y);
        if (!edge) PubSub.default.pub("showToast", "toast.civilsite.noEdge");
        return edge;
    }

    /**
     * Asks where the dimension line goes, with the finished dimension following the
     * finger, then keeps it on screen with its value. `marks` stay shown meanwhile, so it
     * is clear what is being dimensioned.
     */
    private async place(measured: Measured, marks: XYZ[], whole?: string) {
        const view = this.view;
        if (!view) return;
        const scale = dimensionScale(view);
        const hint = new Overlay(view.document);
        hint.show(marks, false, COLOR);
        const placed = await this.viewer.trace({
            shape: "point",
            color: COLOR,
            tip: measured.type === "radius" ? "phone.tip.leader" : "phone.tip.place",
            free: true,
            preview: (point) => (point ? dimensionMeshes(view, measured, point, scale) : []),
        });
        hint.clear();
        const offset = placed?.points[0];
        if (!offset) return;
        const geometry = layout(view, measured, offset, scale);
        if (!geometry) return;

        const mm = this.mm;
        const overlay = new Overlay(view.document);
        overlay.showSegments(segmentsOf(geometry), COLOR);
        let text: string;
        if (measured.type === "radius") {
            const r = geometry.value * mm;
            overlay.label(view, `R${Math.round(r)}`, geometry.textPosition);
            text = I18n.translate("phone.dim.radius{0}{1}", formatDistance(r), formatDistance(2 * r));
        } else {
            const d = geometry.value * mm;
            overlay.label(view, `${Math.round(d)}`, geometry.textPosition);
            text = I18n.translate("civilsite.distance{0}", formatDistance(d));
            if (whole) text = I18n.translate("phone.dim.segment{0}{1}", text, whole);
        }
        this.viewer.showResult(overlay, text);
    }

    /** Tap a polyline for its whole length; or "Tap points instead" along a wall. */
    private async polyline() {
        await this.viewer.run(async () => {
            let byPoints = false;
            const view = this.view;
            const tapped = await this.viewer.trace({
                shape: "point",
                color: COLOR,
                tip: "phone.tip.pline",
                free: true,
                extra: (tracer) => [
                    button("phone.pline.points", () => {
                        byPoints = true;
                        tracer.cancel();
                    }),
                ],
            });
            if (!view) return;
            if (byPoints) {
                await this.path();
                return;
            }
            if (!tapped?.screen) return;
            const edge: EdgeGeometry | undefined = edgeAt(view, tapped.screen.x, tapped.screen.y);
            if (!edge) {
                PubSub.default.pub("showToast", "toast.civilsite.noEdge");
                return;
            }
            const overlay = new Overlay(view.document);
            overlay.showSegments(edge.node ? outlineOf(edge.node) : [], COLOR);
            const length = formatLength(edge.nodeLength * this.mm);
            const text =
                edge.nodeEdges > 1
                    ? I18n.translate("phone.dim.pline{0}{1}", length, edge.nodeEdges)
                    : I18n.translate("phone.dim.length{0}", length);
            this.viewer.showResult(overlay, text);
        });
    }

    private async path() {
        const view = this.view;
        const lengthOf = (points: readonly XYZ[]) => pathLength(points.map((p) => [p.x, p.y])) * this.mm;
        const traced = await this.viewer.trace({
            shape: "path",
            color: COLOR,
            tip: "phone.tip.path",
            value: (points) => I18n.translate("phone.dim.length{0}", formatLength(lengthOf(points))),
        });
        if (!view || !traced || traced.points.length < 2) return;
        const overlay = new Overlay(view.document);
        overlay.show(traced.points, false, COLOR);
        this.viewer.showResult(
            overlay,
            I18n.translate("phone.dim.length{0}", formatLength(lengthOf(traced.points))),
        );
    }
}

/**
 * The drawing's dimension style, scaled so the arrows are ARROW_PX on screen now. A
 * site plan in mm would otherwise draw 2.5 mm arrows on a 30 m slab: invisible.
 */
function dimensionScale(view: IView): number {
    const arrow = DimensionSetup.resolve().arrowSize;
    const wanted = ARROW_PX * worldUnitsPerPixel(view);
    return arrow > 0 && wanted > 0 ? wanted / arrow : 1;
}

function layout(view: IView, measured: Measured, offset: XYZ, scale: number) {
    const workplane = view.workplane;
    return buildDimensionGeometry({
        type: measured.type,
        start: measured.start,
        end: measured.end,
        radius: measured.radius,
        offsetPoint: offset,
        frame: { normal: workplane.normal, xAxis: workplane.xvec },
        settings: { overallScale: scale },
    });
}

/** The dimension's lines, with each filled arrow drawn as its outline. */
function segmentsOf(geometry: { lines: number[]; arrows: number[] }): number[] {
    const segments = [...geometry.lines];
    const a = geometry.arrows;
    for (let i = 0; i + 8 < a.length; i += 9) {
        const [p, q, r] = [a.slice(i, i + 3), a.slice(i + 3, i + 6), a.slice(i + 6, i + 9)];
        segments.push(...p, ...q, ...q, ...r, ...r, ...p);
    }
    return segments;
}

function dimensionMeshes(view: IView, measured: Measured, offset: XYZ, scale: number): ShapeMeshData[] {
    const geometry = layout(view, measured, offset, scale);
    return geometry ? [segmentsMesh(segmentsOf(geometry), COLOR, "solid", 2)] : [];
}
