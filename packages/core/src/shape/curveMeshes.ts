import { VisualConfig } from "../config";
import type { XYZLike } from "../math";
import type { EdgeMeshData, IShapeMeshData, ShapeMeshRange, VertexMeshData } from "./meshData";
import type { ISubShape } from "./shape";

/**
 * Display meshes for the simplest 2D bodies - line, arc, circle, polyline, point - worked
 * out in plain arithmetic instead of by the geometry kernel.
 *
 * Drawing a body normally means building its OpenCascade shape and tessellating it, and
 * for an imported drawing of tens of thousands of entities that is most of the import.
 * None of it is needed just to put the lines on screen: these bodies are a handful of
 * numbers, and their tessellation is a few lines of trigonometry. So a body that has not
 * been asked for its shape yet draws from one of these, and the kernel only runs for the
 * entities something actually touches - hovered, snapped to, picked, edited.
 *
 * The meshes copy the kernel's on every point that is observable:
 *
 * - The same segments-as-point-pairs layout, and one `range` per kernel edge, in the
 *   kernel's edge order, so a picked segment maps to the same sub-edge either way.
 * - `range[i].shape` is the kernel's own sub-edge, fetched on first read (see `lazyRange`)
 *   - picking and window selection get exactly what they always got, just later.
 * - Arcs are divided as the kernel's tangential-deflection sampler divides them: no more
 *   than ANGLE_DEFLECTION radians a segment, tightened by a chord-height tolerance of
 *   LINEAR_DEFLECTION times the curve's average bounding-box size (cpp/src/mesher.cpp
 *   and boundingBoxRatio in cpp/src/utils.cpp). The counts can differ by a segment or
 *   so; at the chord heights involved that is below a pixel.
 * - A circle starts where the kernel's starts, on gp_Ax2's default X direction for its
 *   normal, so a dashed circle's dashes do not shift when it moves to the kernel mesh.
 */

const ANGLE_DEFLECTION = 0.2;
const LINEAR_DEFLECTION = 0.005;
/** Precision::Confusion() - below this the kernel treats two points as one. */
const CONFUSION = 1e-7;

type Vec = [number, number, number];

/** Resolves sub-edge `index` of the kernel shape, building the shape if need be. */
export type SubShapeResolver = (index: number) => ISubShape | undefined;

/**
 * A range whose `shape` is looked up only when read. Picking reads it for the one object
 * under the cursor; nothing reads it just to draw.
 */
function lazyRange(start: number, count: number, index: number, resolve: SubShapeResolver): ShapeMeshRange {
    let shape: ISubShape | undefined;
    return {
        start,
        count,
        get shape() {
            shape ??= resolve(index);
            return shape as ISubShape;
        },
    };
}

function edgeMesh(position: number[] | Float32Array, ranges: ShapeMeshRange[]): IShapeMeshData {
    const edges: EdgeMeshData = {
        lineType: "solid",
        position: position instanceof Float32Array ? position : new Float32Array(position),
        range: ranges,
        color: VisualConfig.defaultEdgeColor,
    };
    return { edges, faces: undefined, vertexs: undefined };
}

const vec = (p: XYZLike): Vec => [p.x, p.y, p.z];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
];
const length = (a: Vec) => Math.hypot(a[0], a[1], a[2]);

function normalized(a: Vec): Vec | undefined {
    const l = length(a);
    return l < CONFUSION ? undefined : [a[0] / l, a[1] / l, a[2] / l];
}

/** gp_Ax2(P, N)'s X direction: OpenCascade's rule for picking one when only N is given. */
function defaultXDirection(n: Vec): Vec {
    const [a, b, c] = n;
    const aa = Math.abs(a);
    const ab = Math.abs(b);
    const ac = Math.abs(c);
    let d: Vec;
    if (ab <= aa && ab <= ac) {
        d = aa > ac ? [-c, 0, a] : [c, 0, -a];
    } else if (aa <= ab && aa <= ac) {
        d = ab > ac ? [0, -c, b] : [0, c, -b];
    } else {
        d = aa > ab ? [-b, a, 0] : [b, -a, 0];
    }
    return normalized(d) ?? [1, 0, 0];
}

/**
 * The arc's extent along one axis. That coordinate is `c + r·A·cos(t - φ)`, so between
 * the end points it can only peak where the cosine does, at t = φ and φ + π.
 */
function axisExtent(c: number, xk: number, yk: number, radius: number, from: number, to: number): number {
    const at = (t: number) => c + radius * (Math.cos(t) * xk + Math.sin(t) * yk);
    let lo = Math.min(at(from), at(to));
    let hi = Math.max(at(from), at(to));
    const phase = Math.atan2(yk, xk);
    for (const peak of [phase, phase + Math.PI]) {
        // The first copy of `peak` at or after `from`, by whole turns.
        const t = peak + Math.ceil((from - peak) / (Math.PI * 2)) * Math.PI * 2;
        if (t <= to) {
            lo = Math.min(lo, at(t));
            hi = Math.max(hi, at(t));
        }
    }
    return hi - lo;
}

/**
 * Points of the arc `center + radius·(cos t·x + sin t·y)` for t from `from` to `to`
 * (from < to), as consecutive point pairs.
 */
function arcPositions(center: Vec, x: Vec, y: Vec, radius: number, from: number, to: number): Float32Array {
    // The kernel's chord tolerance is relative to the curve's own bounding box.
    let size = 0;
    for (let k = 0; k < 3; k++) size += axisExtent(center[k], x[k], y[k], radius, from, to);
    let deflection = (size / 3) * LINEAR_DEFLECTION;
    if (deflection < CONFUSION) deflection = 1;

    const ratio = deflection / radius;
    const chordAngle = ratio < 1 ? 2 * Math.acos(1 - ratio) : Math.PI;
    const step = Math.max(1e-10, Math.min(ANGLE_DEFLECTION, chordAngle));
    const sweep = to - from;
    const segments = Math.floor(sweep / step) + 1;

    const position = new Float32Array(segments * 6);
    let px = center[0] + radius * (Math.cos(from) * x[0] + Math.sin(from) * y[0]);
    let py = center[1] + radius * (Math.cos(from) * x[1] + Math.sin(from) * y[1]);
    let pz = center[2] + radius * (Math.cos(from) * x[2] + Math.sin(from) * y[2]);
    for (let i = 1, j = 0; i <= segments; i++, j += 6) {
        const t = from + (sweep * i) / segments;
        const c = Math.cos(t) * radius;
        const s = Math.sin(t) * radius;
        const nx = center[0] + c * x[0] + s * y[0];
        const ny = center[1] + c * x[1] + s * y[1];
        const nz = center[2] + c * x[2] + s * y[2];
        position[j] = px;
        position[j + 1] = py;
        position[j + 2] = pz;
        position[j + 3] = nx;
        position[j + 4] = ny;
        position[j + 5] = nz;
        px = nx;
        py = ny;
        pz = nz;
    }
    return position;
}

export class CurveMeshes {
    static line(start: XYZLike, end: XYZLike, resolve: SubShapeResolver): IShapeMeshData | undefined {
        if (length(sub(vec(end), vec(start))) < CONFUSION) return undefined;
        return edgeMesh([start.x, start.y, start.z, end.x, end.y, end.z], [lazyRange(0, 2, 0, resolve)]);
    }

    /** `angle` in degrees, signed the way ArcNode stores it: negative sweeps clockwise. */
    static arc(
        normal: XYZLike,
        center: XYZLike,
        start: XYZLike,
        angle: number,
        resolve: SubShapeResolver,
    ): IShapeMeshData | undefined {
        const n = normalized(vec(normal));
        const c = vec(center);
        const fromCenter = sub(vec(start), c);
        const radius = length(fromCenter);
        const x = normalized(fromCenter);
        if (!n || !x || angle === 0) return undefined;

        const y = cross(n, x);
        const rad = (angle * Math.PI) / 180;
        // The kernel builds a negative sweep as [2π + rad, 2π], so it runs towards the
        // start point rather than away from it; same direction here, for dash phase.
        const position =
            rad >= 0 ? arcPositions(c, x, y, radius, 0, rad) : arcPositions(c, x, y, radius, rad, 0);
        return edgeMesh(position, [lazyRange(0, position.length / 3, 0, resolve)]);
    }

    static circle(
        normal: XYZLike,
        center: XYZLike,
        radius: number,
        resolve: SubShapeResolver,
    ): IShapeMeshData | undefined {
        const n = normalized(vec(normal));
        if (!n || radius < CONFUSION) return undefined;

        const x = defaultXDirection(n);
        const y = cross(n, x);
        const position = arcPositions(vec(center), x, y, radius, 0, Math.PI * 2);
        return edgeMesh(position, [lazyRange(0, position.length / 3, 0, resolve)]);
    }

    /**
     * An open or closed polyline, one kernel edge per segment. A point that repeats the
     * one before it makes no edge in the kernel (BRepBuilderAPI_MakePolygon drops it), so
     * it makes none here, or every later segment would map to the wrong sub-edge.
     */
    static polyline(points: readonly XYZLike[], resolve: SubShapeResolver): IShapeMeshData | undefined {
        const position: number[] = [];
        const ranges: ShapeMeshRange[] = [];
        let previous: Vec | undefined;
        for (const p of points) {
            const point = vec(p);
            if (previous && length(sub(point, previous)) >= CONFUSION) {
                ranges.push(lazyRange(position.length / 3, 2, ranges.length, resolve));
                position.push(...previous, ...point);
            }
            if (!previous || length(sub(point, previous)) >= CONFUSION) previous = point;
        }
        if (ranges.length === 0) return undefined;
        return edgeMesh(position, ranges);
    }

    /** A point draws as one vertex, which is all the kernel's mesh of a vertex holds. */
    static point(position: XYZLike, resolve: SubShapeResolver): IShapeMeshData {
        let shape: ISubShape | undefined;
        const vertexs: VertexMeshData = {
            position: new Float32Array([position.x, position.y, position.z]),
            color: VisualConfig.defaultEdgeColor,
            range: [
                {
                    start: 0,
                    count: 1,
                    get shape() {
                        shape ??= resolve(0);
                        return shape as ISubShape;
                    },
                },
            ],
            size: 3,
        };
        return { edges: undefined, faces: undefined, vertexs };
    }
}
