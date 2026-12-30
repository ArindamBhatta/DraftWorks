import { expect, test } from "@rstest/core";
import { XYZ } from "../math";
import { GeometryUtils } from "./geometryUtils";
import type { IWire } from "./shape";
import { ShapeTypes } from "./shapeType";

const at = (x: number, y: number) => new XYZ({ x, y, z: 0 });

/** A closed wire of straight edges through `points`. */
function wire(...points: XYZ[]): IWire {
    const edges = points.map((start, i) => {
        const end = points[(i + 1) % points.length];
        const curve = {
            firstParameter: () => 0,
            lastParameter: () => 1,
            value: (t: number) => (t ? end : start),
        };
        return { curve };
    });
    return { shapeType: ShapeTypes.wire, findSubShapes: () => edges, orientation: () => "forward" } as any;
}

test("a boundary with a corner partway along a straight side still has a normal", () => {
    // Real hatches start like this. It used to fail the whole import.
    const normal = GeometryUtils.normal(wire(at(0, 0), at(5, 0), at(10, 0), at(10, 10), at(0, 10)));
    expect(normal.z).toBeCloseTo(1);
});

test("a boundary with no area falls back to the drawing plane", () => {
    expect(GeometryUtils.isCCW(XYZ.unitZ, wire(at(0, 0), at(10, 0)))).toBe(true);
});
