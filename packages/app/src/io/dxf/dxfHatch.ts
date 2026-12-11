/**
 * Reading a HATCH: its boundary loops, and which of them are holes.
 *
 * A HATCH is the one entity whose group codes cannot be looked up once each. Its
 * boundary is a list of paths, each path a list of edges or vertices, and the same codes
 * (10/20, 40, 72, 73, 97 ...) mean different things depending on where in that list they
 * fall - so it is read as a stream, using the counts the file gives. Plain data in, plain
 * data out: no document or kernel, so it is testable on its own.
 */

import { bulgeArc, bulgeOfSweep, sampleCount, sampleSpline } from "./dxfGeometry";
import type { DxfHatchLoop, DxfPolylineVertex, DxfVec } from "./dxfModel";
import { dxfVec } from "./dxfModel";
import type { DxfTag } from "./dxfReader";

const DEG = Math.PI / 180;

/** Boundary path flag (group 92): the path is a polyline rather than a chain of edges. */
const PATH_POLYLINE = 2;

export interface HatchData {
    pattern: string;
    elevation: number;
    loops: DxfHatchLoop[];
}

/** Reads a HATCH record's tags. Anything it cannot make sense of is skipped, never thrown. */
export function readHatch(tags: readonly DxfTag[]): HatchData {
    const reader = new TagReader(tags);
    let pattern = "";
    let elevation = 0;
    // Everything before the path count (91) is header: the elevation point, the pattern
    // name, the solid flag. The pattern definition and seed points after the paths reuse
    // codes 10/20/30, so the header is read only up to here.
    while (!reader.done && reader.code !== 91) {
        if (reader.code === 2) pattern = reader.text();
        else if (reader.code === 30) elevation = reader.number();
        reader.next();
    }
    const loops: DxfHatchLoop[] = [];
    if (reader.done) return { pattern, elevation, loops };

    const pathCount = Math.trunc(reader.number());
    reader.next();
    for (let p = 0; p < pathCount; p++) {
        if (!reader.skipTo(92)) break;
        const flags = Math.trunc(reader.number());
        reader.next();
        const vertices = flags & PATH_POLYLINE ? readPolylinePath(reader) : readEdgePath(reader);
        const loop = cleanLoop(vertices);
        if (loop.length >= 2) loops.push({ vertices: loop });
    }
    return { pattern: pattern.trim(), elevation, loops };
}

/** Groups 72 (has bulge), 73 (closed), 93 (count), then 10/20[/42] per vertex. */
function readPolylinePath(reader: TagReader): DxfPolylineVertex[] {
    let hasBulge = false;
    while (!reader.done && reader.code !== 93) {
        if (reader.code === 72) hasBulge = reader.number() !== 0;
        reader.next();
    }
    if (reader.done) return [];
    const count = Math.trunc(reader.number());
    reader.next();
    const vertices: DxfPolylineVertex[] = [];
    for (let v = 0; v < count && !reader.done; v++) {
        const x = reader.take(10);
        const y = reader.take(20);
        if (x === undefined || y === undefined) break;
        const bulge = hasBulge ? (reader.take(42) ?? 0) : 0;
        vertices.push({ x, y, bulge });
    }
    return vertices;
}

/** Group 93 (edge count), then per edge 72 (type) and that type's own codes. */
function readEdgePath(reader: TagReader): DxfPolylineVertex[] {
    const count = reader.code === 93 ? Math.trunc(reader.number()) : 0;
    if (reader.code === 93) reader.next();
    const vertices: DxfPolylineVertex[] = [];
    for (let e = 0; e < count && !reader.done; e++) {
        const type = reader.take(72);
        if (type === undefined) break;
        switch (type) {
            case 1:
                vertices.push(...lineEdge(reader));
                break;
            case 2:
                vertices.push(...arcEdge(reader));
                break;
            case 3:
                vertices.push(...ellipseEdge(reader));
                break;
            case 4:
                vertices.push(...splineEdge(reader));
                break;
            default:
                return vertices;
        }
    }
    return vertices;
}

/** Each edge gives its start and every point up to, not including, its end: the next edge starts there. */
function lineEdge(reader: TagReader): DxfPolylineVertex[] {
    const x = reader.take(10) ?? 0;
    const y = reader.take(20) ?? 0;
    reader.take(11);
    reader.take(21);
    return [{ x, y, bulge: 0 }];
}

/**
 * A clockwise arc (73 = 0) stores its angles mirrored: it runs from -start to -end. A
 * whole circle is split in two, as a single bulge cannot carry a full turn.
 */
function arcEdge(reader: TagReader): DxfPolylineVertex[] {
    const cx = reader.take(10) ?? 0;
    const cy = reader.take(20) ?? 0;
    const r = reader.take(40) ?? 0;
    const start = reader.take(50) ?? 0;
    const end = reader.take(51) ?? 360;
    const ccw = (reader.take(73) ?? 1) !== 0;
    const sweep = normalizeSweep(end - start) * (ccw ? 1 : -1);
    const from = ccw ? start : -start;
    const at = (degrees: number) => ({
        x: cx + r * Math.cos(degrees * DEG),
        y: cy + r * Math.sin(degrees * DEG),
    });
    if (Math.abs(sweep) >= 360 - 1e-9) {
        const half = sweep / 2;
        return [
            { ...at(from), bulge: bulgeOfSweep(half) },
            { ...at(from + half), bulge: bulgeOfSweep(half) },
        ];
    }
    return [{ ...at(from), bulge: bulgeOfSweep(sweep) }];
}

/** Centre, major axis end (relative), minor/major ratio, then start/end like an arc. Sampled. */
function ellipseEdge(reader: TagReader): DxfPolylineVertex[] {
    const cx = reader.take(10) ?? 0;
    const cy = reader.take(20) ?? 0;
    const mx = reader.take(11) ?? 1;
    const my = reader.take(21) ?? 0;
    const ratio = reader.take(40) ?? 1;
    const start = reader.take(50) ?? 0;
    const end = reader.take(51) ?? 360;
    const ccw = (reader.take(73) ?? 1) !== 0;
    const major = Math.hypot(mx, my);
    if (major < 1e-12) return [];
    const ux = mx / major;
    const uy = my / major;
    const minor = major * ratio;
    const sweep = normalizeSweep(end - start) * DEG * (ccw ? 1 : -1);
    const from = (ccw ? start : -start) * DEG;
    const count = sampleCount(major, sweep);
    const points: DxfPolylineVertex[] = [];
    for (let i = 0; i < count; i++) {
        const t = from + (i / count) * sweep;
        const px = major * Math.cos(t);
        const py = minor * Math.sin(t);
        points.push({ x: cx + px * ux - py * uy, y: cy + px * uy + py * ux, bulge: 0 });
    }
    return points;
}

/**
 * 94 degree, 73 rational, 74 periodic, 95 knot count, 96 control point count, the knots
 * (40), the control points (10/20, with 42 weights when rational), then - in newer files
 * only - 97 fit point count, the fit points (11/21) and two end tangents (12/22, 13/23).
 */
function splineEdge(reader: TagReader): DxfPolylineVertex[] {
    const degree = Math.trunc(reader.take(94) ?? 3);
    const rational = (reader.take(73) ?? 0) !== 0;
    reader.take(74);
    const knotCount = Math.trunc(reader.take(95) ?? 0);
    const controlCount = Math.trunc(reader.take(96) ?? 0);
    const knots: number[] = [];
    for (let i = 0; i < knotCount; i++) {
        const knot = reader.take(40);
        if (knot === undefined) break;
        knots.push(knot);
    }
    const controlPoints: DxfVec[] = [];
    const weights: number[] = [];
    for (let i = 0; i < controlCount; i++) {
        const x = reader.take(10);
        const y = reader.take(20);
        if (x === undefined || y === undefined) break;
        controlPoints.push(dxfVec(x, y, 0));
        if (rational) weights.push(reader.take(42) ?? 1);
    }
    const fitPoints: DxfVec[] = [];
    if (reader.code === 97) {
        const fitCount = Math.trunc(reader.number());
        reader.next();
        for (let i = 0; i < fitCount; i++) {
            const x = reader.take(11);
            const y = reader.take(21);
            if (x === undefined || y === undefined) break;
            fitPoints.push(dxfVec(x, y, 0));
        }
        for (const code of [12, 22, 13, 23]) reader.take(code);
    }
    const sampled = sampleSpline({
        type: "spline",
        layer: "",
        degree,
        closed: false,
        controlPoints,
        knots,
        weights,
        fitPoints,
    });
    const points = sampled.length >= 2 ? sampled : fitPoints;
    return points.slice(0, -1).map((p) => ({ x: p.x, y: p.y, bulge: 0 }));
}

/** Drops repeated points, and a last point that only repeats the first: a loop is closed anyway. */
function cleanLoop(vertices: DxfPolylineVertex[]): DxfPolylineVertex[] {
    const same = (a: DxfPolylineVertex, b: DxfPolylineVertex) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-9;
    const loop: DxfPolylineVertex[] = [];
    for (const v of vertices) {
        const last = loop.at(-1);
        if (last && same(last, v)) {
            // Keep the arc of whichever of the two carried one.
            if (last.bulge === 0) last.bulge = v.bulge;
            continue;
        }
        loop.push({ ...v });
    }
    while (loop.length > 1 && same(loop[0], loop[loop.length - 1])) loop.pop();
    return loop;
}

/** DXF arcs run counter-clockwise from start to end; equal angles mean a whole circle. */
function normalizeSweep(degrees: number): number {
    const sweep = ((degrees % 360) + 360) % 360;
    return sweep === 0 ? 360 : sweep;
}

// ------------------------------------------------------------------ outer loops and holes

/** A loop as points, its arcs sampled: for working out which loop lies in which. */
export function loopOutline(loop: DxfHatchLoop): { x: number; y: number }[] {
    const v = loop.vertices;
    const points: { x: number; y: number }[] = [];
    for (let i = 0; i < v.length; i++) {
        const start = v[i];
        const end = v[(i + 1) % v.length];
        points.push({ x: start.x, y: start.y });
        const arc = start.bulge === 0 ? undefined : bulgeArc(start, end, start.bulge);
        if (!arc) continue;
        const from = Math.atan2(start.y - arc.center.y, start.x - arc.center.x);
        const sweep = arc.sweep * DEG;
        const count = sampleCount(arc.radius, sweep);
        for (let s = 1; s < count; s++) {
            const a = from + (s / count) * sweep;
            points.push({
                x: arc.center.x + arc.radius * Math.cos(a),
                y: arc.center.y + arc.radius * Math.sin(a),
            });
        }
    }
    return points;
}

/** Shoelace, always positive. */
export function outlineArea(points: readonly { x: number; y: number }[]): number {
    let twice = 0;
    for (let i = 0; i < points.length; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        twice += a.x * b.y - b.x * a.y;
    }
    return Math.abs(twice) / 2;
}

/** Even-odd ray cast. */
export function insideOutline(points: readonly { x: number; y: number }[], x: number, y: number): boolean {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[i];
        const b = points[j];
        if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
}

/**
 * Sorts a hatch's loops into regions: each outer loop with the holes directly inside it.
 * A loop inside an even number of others is an outer loop, inside an odd number a hole -
 * AutoCAD's "normal" island detection - so an island in a hole is filled again. Indices
 * into `loops`.
 */
export function hatchRegions(loops: readonly DxfHatchLoop[]): { outer: number; holes: number[] }[] {
    const outlines = loops.map(loopOutline);
    const areas = outlines.map(outlineArea);
    // j contains i: bigger, and i's first point is inside j.
    const contains = (j: number, i: number) =>
        j !== i && areas[j] > areas[i] && insideOutline(outlines[j], outlines[i][0].x, outlines[i][0].y);
    const parents = loops.map((_, i) => loops.map((_, j) => j).filter((j) => contains(j, i)));
    const depth = parents.map((p) => p.length);

    const regions = new Map<number, number[]>();
    loops.forEach((_, i) => {
        if (areas[i] <= 0) return;
        if (depth[i] % 2 === 0) {
            if (!regions.has(i)) regions.set(i, []);
            return;
        }
        // Its outer loop is the smallest of the loops it sits in that is one level up.
        const outer = parents[i]
            .filter((j) => depth[j] === depth[i] - 1)
            .sort((a, b) => areas[a] - areas[b])[0];
        if (outer === undefined) return;
        const holes = regions.get(outer) ?? [];
        holes.push(i);
        regions.set(outer, holes);
    });
    return [...regions].map(([outer, holes]) => ({ outer, holes }));
}

// ------------------------------------------------------------------ tag stream

class TagReader {
    private index = 0;

    constructor(private readonly tags: readonly DxfTag[]) {}

    get done() {
        return this.index >= this.tags.length;
    }

    get code() {
        return this.tags[this.index]?.code;
    }

    next() {
        this.index++;
    }

    number(): number {
        const value = Number.parseFloat(this.tags[this.index]?.value.trim() ?? "");
        return Number.isFinite(value) ? value : 0;
    }

    text(): string {
        return this.tags[this.index]?.value ?? "";
    }

    /** The value if the current tag has this code (and moves past it), else undefined. */
    take(code: number): number | undefined {
        if (this.code !== code) return undefined;
        const value = this.number();
        this.next();
        return value;
    }

    /** Moves to the next tag with this code; false if there is none. */
    skipTo(code: number): boolean {
        while (!this.done && this.code !== code) this.next();
        return !this.done;
    }
}
