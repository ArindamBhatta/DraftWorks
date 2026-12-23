// CurveMeshes stands in for the kernel's mesh until a body's shape is needed, so what
// these pin is the part of that mesh other code reads: the segment layout, one range per
// kernel edge in the kernel's order, and sub-shapes that are only fetched when asked for.

import { expect, test } from "@rstest/core";
import { CurveMeshes } from "./curveMeshes";
import type { ISubShape } from "./shape";

const p = (x: number, y: number, z = 0) => ({ x, y, z });
const never = () => {
    throw new Error("the kernel was asked for a shape just to draw");
};

/** The mesh's segments as rounded [x0, y0, x1, y1] rows. */
function segments(position: Float32Array) {
    const rows: number[][] = [];
    for (let i = 0; i < position.length; i += 6) {
        rows.push(
            [position[i], position[i + 1], position[i + 3], position[i + 4]].map(
                (v) => Math.round(v * 1e4) / 1e4,
            ),
        );
    }
    return rows;
}

test("a line is one segment and one edge", () => {
    const mesh = CurveMeshes.line(p(0, 0), p(3, 4), never)!;
    expect(segments(mesh.edges!.position)).toEqual([[0, 0, 3, 4]]);
    expect(mesh.edges!.range.map((r) => [r.start, r.count])).toEqual([[0, 2]]);
    expect(mesh.faces).toBeUndefined();
    expect(mesh.vertexs).toBeUndefined();
});

test("drawing never builds the kernel shape; reading a range's shape does, once", () => {
    const calls: number[] = [];
    const sub = { id: "edge" } as unknown as ISubShape;
    const mesh = CurveMeshes.polyline([p(0, 0), p(1, 0), p(1, 1)], (i) => {
        calls.push(i);
        return sub;
    })!;
    expect(calls).toEqual([]);

    expect(mesh.edges!.range[1].shape).toBe(sub);
    expect(mesh.edges!.range[1].shape).toBe(sub);
    expect(calls).toEqual([1]);
});

test("a repeated polyline point makes no edge, so later edges keep their kernel index", () => {
    const mesh = CurveMeshes.polyline([p(0, 0), p(1, 0), p(1, 0), p(1, 1), p(0, 0)], never)!;
    expect(segments(mesh.edges!.position)).toEqual([
        [0, 0, 1, 0],
        [1, 0, 1, 1],
        [1, 1, 0, 0],
    ]);
    expect(mesh.edges!.range.map((r) => [r.start, r.count])).toEqual([
        [0, 2],
        [2, 2],
        [4, 2],
    ]);
});

test("degenerate input gives no mesh, so the body falls back to the kernel", () => {
    expect(CurveMeshes.line(p(1, 1), p(1, 1), never)).toBeUndefined();
    expect(CurveMeshes.polyline([p(1, 1), p(1, 1)], never)).toBeUndefined();
    expect(CurveMeshes.circle(p(0, 0, 1), p(0, 0), 0, never)).toBeUndefined();
    expect(CurveMeshes.arc(p(0, 0, 1), p(0, 0), p(0, 0), 90, never)).toBeUndefined();
});

test("a circle on the XY plane starts on +X, where the kernel's does, and closes", () => {
    const position = CurveMeshes.circle(p(0, 0, 1), p(10, 20), 5, never)!.edges!.position;
    const rows = segments(position);
    expect(rows[0].slice(0, 2)).toEqual([15, 20]);
    expect(rows.at(-1)!.slice(2)).toEqual([15, 20]);
    // Counter-clockwise about +Z: the first step goes up from +X.
    expect(rows[0][3]).toBeGreaterThan(20);
    // The kernel's 0.2 rad angular limit: floor(2π / 0.2) + 1 segments.
    expect(rows.length).toBe(32);
});

test("an arc sweeps counter-clockwise for a positive angle and clockwise for a negative one", () => {
    const ccw = segments(CurveMeshes.arc(p(0, 0, 1), p(0, 0), p(10, 0), 90, never)!.edges!.position);
    expect(ccw[0].slice(0, 2)).toEqual([10, 0]);
    expect(ccw.at(-1)!.slice(2)).toEqual([0, 10]);

    // The kernel runs a negative sweep from its far end back to the start point.
    const cw = segments(CurveMeshes.arc(p(0, 0, 1), p(0, 0), p(10, 0), -90, never)!.edges!.position);
    expect(cw[0].slice(0, 2)).toEqual([0, -10]);
    expect(cw.at(-1)!.slice(2)).toEqual([10, 0]);
});

test("every arc point lies on the circle, and the chord sag stays within the kernel's tolerance", () => {
    const radius = 50;
    const position = CurveMeshes.arc(p(0, 0, 1), p(0, 0), p(radius, 0), 37, never)!.edges!.position;
    let worstSag = 0;
    for (let i = 0; i < position.length; i += 6) {
        expect(Math.hypot(position[i], position[i + 1])).toBeCloseTo(radius, 4);
        const midX = (position[i] + position[i + 3]) / 2;
        const midY = (position[i + 1] + position[i + 4]) / 2;
        worstSag = Math.max(worstSag, radius - Math.hypot(midX, midY));
    }
    // 0.5% of the arc's average bounding-box size, as boundingBoxRatio computes it.
    const chord = 2 * radius * Math.sin((37 * Math.PI) / 360);
    expect(worstSag).toBeLessThan(((chord + chord) / 3) * 0.005 + 1e-6);
});

test("a point is one vertex, with its sub-shape fetched lazily too", () => {
    let calls = 0;
    const mesh = CurveMeshes.point(p(4, 5, 6), () => {
        calls++;
        return undefined;
    });
    expect(Array.from(mesh.vertexs!.position)).toEqual([4, 5, 6]);
    expect(mesh.edges).toBeUndefined();
    expect(calls).toBe(0);
});
