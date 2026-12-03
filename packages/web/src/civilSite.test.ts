import { type IShape, Result, ShapeTypes } from "@draftworks/core";
import { expect, test } from "@rstest/core";
import { civilSiteChannel, measureShapes } from "./civilSite";
import { parseStartupParams } from "./startupParams";

// Just enough of IShape for measuring: the kernel itself is not loaded in tests.
const edge = (length: number) => ({ shapeType: ShapeTypes.edge, length: () => length }) as unknown as IShape;
const face = (area: number) =>
    ({ shapeType: ShapeTypes.face, area: () => area, dispose() {} }) as unknown as IShape;
const wire = (closed: boolean, edges: IShape[], area = 0) =>
    ({
        shapeType: ShapeTypes.wire,
        isClosed: () => closed,
        toFace: () => Result.ok(face(area)),
        edgeLoop: () => edges,
    }) as unknown as IShape;
const compound = (parts: Partial<Record<number, IShape[]>>) =>
    ({ shapeType: ShapeTypes.compound, findSubShapes: (t: number) => parts[t] ?? [] }) as unknown as IShape;

test("a closed outline gives its area, a line its length, in mm", () => {
    // Drawing in metres: 1 unit = 1000 mm.
    const m = measureShapes([wire(true, [], 48.6), edge(5.2)], 1000);
    expect(m.areaMm2).toBeCloseTo(48.6e6);
    expect(m.lengthMm).toBeCloseTo(5200);
    expect(m.count).toBe(2);
});

test("an open polyline is measured along its edges", () => {
    expect(measureShapes([wire(false, [edge(3000), edge(4000)])], 1).lengthMm).toBe(7000);
});

test("a compound counts its faces only, not their edges again", () => {
    const hatch = compound({ [ShapeTypes.face]: [face(2), face(3)], [ShapeTypes.edge]: [edge(99)] });
    const m = measureShapes([hatch], 1);
    expect(m.areaMm2).toBe(5);
    expect(m.lengthMm).toBe(0);
});

test("the button is only for CivilSite, and only when the app gave its channel", () => {
    expect(parseStartupParams("?host=civilsite&url=a.dwg").host).toBe("civilsite");
    expect(civilSiteChannel("civilsite")).toBeUndefined();
    const channel = { postMessage() {} };
    (globalThis as { CivilSite?: unknown }).CivilSite = channel;
    expect(civilSiteChannel("civilsite")).toBe(channel);
    expect(civilSiteChannel(undefined)).toBeUndefined();
    delete (globalThis as { CivilSite?: unknown }).CivilSite;
});
