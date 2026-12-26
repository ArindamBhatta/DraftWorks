import {
    CurveUtils,
    DimensionAnnotation,
    GeometryNode,
    type ICircle,
    type IDocument,
    type IEdge,
    type IFace,
    type INode,
    type IShape,
    type IView,
    type IWire,
    NodeUtils,
    ShapeNode,
    ShapeTypes,
    TextAnnotation,
    UnitSetup,
    type VisualShapeData,
    worldUnitsPerPixel,
    type XYZ,
} from "@draftworks/core";

/**
 * Finding what a finger tapped on the plan: the closed shape around (or under) the tap,
 * for AREA, and the edge under it, for a dimension. Plain sums at the top, so they can be
 * tested without a kernel; the kernel-backed lookups below them.
 */

/** Loose 2D segments: `[ax, ay, bx, by, ...]`. */
export type Segments2 = readonly number[];

/** Even-odd ray cast over loose segments, so holes come out right with no loop order. */
export function insideSegments(segments: Segments2, x: number, y: number): boolean {
    let inside = false;
    for (let i = 0; i + 3 < segments.length; i += 4) {
        const ax = segments[i];
        const ay = segments[i + 1];
        const bx = segments[i + 2];
        const by = segments[i + 3];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    return inside;
}

/** Whether (x, y) is within `tolerance` of any segment. */
export function nearSegments(segments: Segments2, x: number, y: number, tolerance: number): boolean {
    for (let i = 0; i + 3 < segments.length; i += 4) {
        if (
            segmentDistance(segments[i], segments[i + 1], segments[i + 2], segments[i + 3], x, y) <= tolerance
        ) {
            return true;
        }
    }
    return false;
}

function segmentDistance(ax: number, ay: number, bx: number, by: number, x: number, y: number): number {
    const dx = bx - ax;
    const dy = by - ay;
    const length2 = dx * dx + dy * dy;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2));
    return Math.hypot(ax + t * dx - x, ay + t * dy - y);
}

/** A candidate for a tap: its outline and how big it is. */
export interface Candidate<T> {
    item: T;
    segments: Segments2;
    area: number;
}

/**
 * The smallest candidate the tap is inside, or right on the outline of. Smallest, so a
 * tap in a room gives the room and not the slab around it - AutoCAD picks the innermost
 * boundary the same way.
 */
export function smallestAround<T>(
    candidates: readonly Candidate<T>[],
    x: number,
    y: number,
    tolerance: number,
): Candidate<T> | undefined {
    let best: Candidate<T> | undefined;
    for (const c of candidates) {
        if (c.area <= 0) continue;
        if (!insideSegments(c.segments, x, y) && !nearSegments(c.segments, x, y, tolerance)) continue;
        if (!best || c.area < best.area) best = c;
    }
    return best;
}

/** A chain of points through the first connected run of segments, for a part's outline. */
export function firstChain(segments: Segments2): [number, number][] {
    const points: [number, number][] = [];
    for (let i = 0; i + 3 < segments.length; i += 4) {
        const last = points.at(-1);
        if (last && Math.hypot(last[0] - segments[i], last[1] - segments[i + 1]) > 1e-6) break;
        if (!last) points.push([segments[i], segments[i + 1]]);
        points.push([segments[i + 2], segments[i + 3]]);
    }
    const first = points[0];
    const end = points.at(-1);
    if (points.length > 1 && first && end && Math.hypot(first[0] - end[0], first[1] - end[1]) < 1e-6) {
        points.pop();
    }
    return points;
}

// ------------------------------------------------------------------ the drawing

/** A closed shape on the drawing, in world coordinates. Sizes in mm. */
export interface Region {
    node: ShapeNode;
    /** Its outline as world segments, 3D: `[ax, ay, az, bx, by, bz, ...]`. */
    outline: number[];
    areaMm2: number;
    perimeterMm: number;
    /** Filled: a hatch. */
    filled: boolean;
}

/** Every visible shape on the drawing, through folders and imported blocks. */
export function visibleShapes(document: IDocument): ShapeNode[] {
    const nodes: INode[] = [];
    NodeUtils.nodeOrChildrenAppendToNodes(nodes, document.modelManager.rootNode);
    const hiddenLayers = new Set(document.modelManager.layers.filter((l) => !l.visible).map((l) => l.id));
    return nodes.filter(
        (n): n is ShapeNode =>
            n instanceof ShapeNode &&
            n.visible &&
            n.parentVisible &&
            !hiddenLayers.has(n.layerId) &&
            n.shape.isOk,
    );
}

/** Every visible text on the drawing, through folders and imported blocks. */
export function visibleTexts(document: IDocument): TextAnnotation[] {
    const nodes: INode[] = [];
    NodeUtils.nodeOrChildrenAppendToNodes(nodes, document.modelManager.rootNode);
    const hiddenLayers = new Set(document.modelManager.layers.filter((l) => !l.visible).map((l) => l.id));
    return nodes.filter(
        (n): n is TextAnnotation =>
            n instanceof TextAnnotation && n.visible && n.parentVisible && !hiddenLayers.has(n.layerId),
    );
}

/** More slant than this and a linear dimension is not trusted - see dimensionEnds. */
const MAX_SLANT = Math.sin((5 * Math.PI) / 180);

/**
 * The two ends of every visible linear and aligned dimension's line, in world
 * coordinates. Dimensions have no edges, so object snap does not see them.
 *
 * A linear dimension whose origins are slanted to its line is left out. The importer does
 * not keep a rotated dimension's angle and lays it flat, so its line can be shorter than
 * what was measured - by the same factor both ways on a slab turned 45°, which would then
 * pass the scale check with a wrong factor.
 */
export function dimensionEnds(document: IDocument): XYZ[] {
    const nodes: INode[] = [];
    NodeUtils.nodeOrChildrenAppendToNodes(nodes, document.modelManager.rootNode);
    const hiddenLayers = new Set(document.modelManager.layers.filter((l) => !l.visible).map((l) => l.id));
    return nodes.flatMap((n) => {
        if (!(n instanceof DimensionAnnotation) || !n.visible || !n.parentVisible) return [];
        if (hiddenLayers.has(n.layerId)) return [];
        const ends = n.geometry()?.ends;
        return ends && !isSlanted(n.startPoint, n.endPoint, ends) ? ends : [];
    });
}

/** Whether the line between the origins is turned away from the dimension line. */
export function isSlanted(start: XYZ, end: XYZ, ends: readonly [XYZ, XYZ]): boolean {
    const span = end.sub(start);
    const line = ends[1].sub(ends[0]);
    return span.cross(line).length() > MAX_SLANT * span.length() * line.length();
}

/** Faces always; wires and edges (a circle, an ellipse) when they close. */
function isClosedShape(shape: IShape): boolean {
    if (shape.shapeType === ShapeTypes.face) return true;
    if (shape.shapeType === ShapeTypes.wire || shape.shapeType === ShapeTypes.edge) return shape.isClosed();
    return false;
}

/**
 * The closed shape a tap at `point` (screen `screen`) is inside, or on the outline of.
 * `filled` picks hatches only; otherwise hatches are left out, so a tap in a slab that is
 * also hatched finds the slab's own outline.
 */
export function regionAt(view: IView, point: XYZ, filled: boolean): Region | undefined {
    const tolerance = 16 * worldUnitsPerPixel(view);
    const candidates: Candidate<ShapeNode>[] = [];
    for (const node of visibleShapes(view.document)) {
        if ((node instanceof GeometryNode && node.filled) !== filled) continue;
        const shape = node.shape.value;
        if (!isClosedShape(shape)) continue;
        const box = node.boundingBox();
        if (
            !box ||
            point.x < box.min.x - tolerance ||
            point.x > box.max.x + tolerance ||
            point.y < box.min.y - tolerance ||
            point.y > box.max.y + tolerance
        ) {
            continue;
        }
        const outline = outlineOf(node);
        const area = areaOf(node);
        if (area === undefined) continue;
        candidates.push({ item: node, segments: flat2(outline), area });
    }
    const best = smallestAround(candidates, point.x, point.y, tolerance);
    if (!best) return undefined;
    const mm = UnitSetup.millimetresPerUnit();
    return {
        node: best.item,
        outline: outlineOf(best.item),
        areaMm2: best.area * mm * mm,
        perimeterMm: (perimeterOf(best.item) ?? 0) * mm,
        filled,
    };
}

/** A node's edges as world segments. The shape's display mesh is cached, so this is cheap. */
export function outlineOf(node: ShapeNode): number[] {
    const shape = node.shape.value;
    const position = shape.mesh.edges?.position ?? shape.edgesMeshPosition().position;
    return node.worldTransform().ofPoints(position);
}

function flat2(segments3: readonly number[]): number[] {
    const flat: number[] = [];
    for (let i = 0; i + 2 < segments3.length; i += 3) flat.push(segments3[i], segments3[i + 1]);
    return flat;
}

/** A node's shape in world space, handed to `use` and disposed after. */
function withWorldShape<T>(node: ShapeNode, use: (shape: IShape) => T): T {
    const shape = node.shape.value.transformedMul(node.worldTransform());
    try {
        return use(shape);
    } finally {
        shape.dispose();
    }
}

/** The area a closed shape bounds, in drawing units², holes taken out. */
function areaOf(node: ShapeNode): number | undefined {
    return withWorldShape(node, (shape) => {
        if (shape.shapeType === ShapeTypes.face) return (shape as IFace).area();
        const wire = shape.shapeType === ShapeTypes.edge ? shapeFactory.wire([shape as IEdge]) : undefined;
        const closed = wire ? (wire.isOk ? wire.value : undefined) : (shape as IWire);
        if (!closed) return undefined;
        const face = closed.toFace();
        if (wire?.isOk) wire.value.dispose();
        if (!face.isOk) return undefined;
        const area = face.value.area();
        face.value.dispose();
        return area;
    });
}

/** Around the outside, in drawing units: a face's outer loop, a wire's or edge's own length. */
function perimeterOf(node: ShapeNode): number | undefined {
    return withWorldShape(node, (shape) => {
        if (shape.shapeType === ShapeTypes.face) return lengthOf((shape as IFace).outerWire());
        return lengthOf(shape);
    });
}

/** Total length of a shape's edges, in drawing units. */
export function lengthOf(shape: IShape): number {
    if (shape.shapeType === ShapeTypes.edge) return (shape as IEdge).length();
    return shape.findSubShapes(ShapeTypes.edge).reduce((sum, e) => sum + (e as IEdge).length(), 0);
}

// ------------------------------------------------------------------ tapped edges

/** What a tapped edge tells a dimension, in world coordinates. */
export interface EdgeGeometry {
    /** Set for a circle or arc. */
    circle?: { center: XYZ; radius: number };
    /** The edge's exact ends: what AutoCAD dimensions an object by. */
    start: XYZ;
    end: XYZ;
    /** The node the edge belongs to, and that node's whole length in drawing units. */
    node?: ShapeNode;
    nodeLength: number;
    /** How many edges the node has: more than one is a polyline. */
    nodeEdges: number;
}

/** The edge under a tap at view pixel (x, y), read exactly off its curve. */
export function edgeAt(view: IView, x: number, y: number): EdgeGeometry | undefined {
    const hits = view.detectShapes(ShapeTypes.edge, x, y);
    const hit = hits.find((h) => h.shape.shapeType === ShapeTypes.edge);
    return hit ? readEdge(hit) : undefined;
}

function readEdge(data: VisualShapeData): EdgeGeometry | undefined {
    const edge = data.shape.transformedMul(data.transform) as IEdge;
    try {
        const curve = edge.curve;
        const geometry: EdgeGeometry = {
            start: curve.startPoint(),
            end: curve.endPoint(),
            nodeLength: 0,
            nodeEdges: 1,
        };
        // The curve off an edge is trimmed; the circle it was cut from is its basis, so
        // an arc reports its full circle's radius - what a radius dimension measures.
        const basis = curve.basisCurve;
        if (CurveUtils.isCircle(basis)) {
            const circle = basis as ICircle;
            geometry.circle = { center: circle.center, radius: circle.radius };
        }
        const node = (data.owner as { node?: unknown } | undefined)?.node;
        if (node instanceof ShapeNode && node.shape.isOk) {
            geometry.node = node;
            geometry.nodeEdges = Math.max(1, node.shape.value.findSubShapes(ShapeTypes.edge).length);
            geometry.nodeLength = withWorldShape(node, lengthOf);
        } else {
            geometry.nodeLength = edge.length();
        }
        return geometry;
    } finally {
        edge.dispose();
    }
}
