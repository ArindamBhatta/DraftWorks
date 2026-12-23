import { describe, expect, test } from "@rstest/core";
import { hatchRegions, loopOutline, outlineArea } from "./dxfHatch";
import type { DxfHatchEntity } from "./dxfModel";
import { readDxf } from "./dxfReader";

/** `code value` pairs separated by `|`, as in dxfCodec.test.ts. */
const dxf = (source: string): string =>
    `${source
        .split("|")
        .map((pair) => pair.trim())
        .filter(Boolean)
        .map((pair) => {
            const space = pair.indexOf(" ");
            return `${pair.slice(0, space)}\n${pair.slice(space + 1)}`;
        })
        .join("\n")}\n`;

const withEntities = (body: string) => dxf(`0 SECTION | 2 ENTITIES | ${body} | 0 ENDSEC | 0 EOF`);

const hatchOf = (body: string): DxfHatchEntity => {
    const drawing = readDxf(withEntities(body));
    const entity = drawing.entities[0];
    if (entity?.type !== "hatch") throw new Error(`expected a hatch, got ${entity?.type}`);
    return entity;
};

const area = (hatch: DxfHatchEntity, loop: number) => outlineArea(loopOutline(hatch.loops[loop]));

/** Arcs are sampled for this check, so a round area is a hair under the exact one. */
const near = (actual: number, expected: number) => expect(Math.abs(actual / expected - 1)).toBeLessThan(1e-3);

// A 6 m x 4 m slab (mm) as a polyline path, with a 1 m x 1 m opening as an edge path of
// four lines. The header's 10/20/30 and the trailing seed point must not be read as loops.
const SLAB = [
    "0 HATCH | 8 SLAB | 100 AcDbHatch | 10 0 | 20 0 | 30 0 | 2 SOLID | 70 1 | 71 0 | 91 2",
    "92 3 | 72 0 | 73 1 | 93 4 | 10 0 | 20 0 | 10 6000 | 20 0 | 10 6000 | 20 4000 | 10 0 | 20 4000 | 97 0",
    "92 16 | 93 4",
    "72 1 | 10 1000 | 20 1000 | 11 2000 | 21 1000",
    "72 1 | 10 2000 | 20 1000 | 11 2000 | 21 2000",
    "72 1 | 10 2000 | 20 2000 | 11 1000 | 21 2000",
    "72 1 | 10 1000 | 20 2000 | 11 1000 | 21 1000 | 97 0",
    "75 0 | 76 1 | 98 1 | 10 3000 | 20 3000",
].join(" | ");

describe("HATCH", () => {
    test("reads a polyline path and an edge path, and nothing from the header or seed points", () => {
        const hatch = hatchOf(SLAB);
        expect(hatch.layer).toBe("SLAB");
        expect(hatch.pattern).toBe("SOLID");
        expect(hatch.loops).toHaveLength(2);
        expect(area(hatch, 0)).toBeCloseTo(24e6);
        expect(area(hatch, 1)).toBeCloseTo(1e6);
    });

    test("the opening is a hole in the slab, so the slab region is 23 m²", () => {
        const hatch = hatchOf(SLAB);
        const regions = hatchRegions(hatch.loops);
        expect(regions).toEqual([{ outer: 0, holes: [1] }]);
        const net = area(hatch, 0) - regions[0].holes.reduce((sum, i) => sum + area(hatch, i), 0);
        expect(net).toBeCloseTo(23e6);
    });

    test("a circle edge (one arc edge, 0-360) becomes a round loop", () => {
        const hatch = hatchOf(
            "0 HATCH | 8 0 | 2 SOLID | 70 1 | 91 1 | 92 1 | 93 1 | 72 2 | 10 0 | 20 0 | 40 500 | 50 0 | 51 360 | 73 1 | 97 0",
        );
        near(area(hatch, 0), Math.PI * 500 * 500);
    });

    test("a clockwise arc edge bulges the same way as its counter-clockwise twin", () => {
        // A half disc: a line across the bottom, then an arc over the top. The clockwise
        // form stores the arc's angles mirrored.
        const ccw = hatchOf(
            "0 HATCH | 8 0 | 91 1 | 92 1 | 93 2 | 72 1 | 10 -1000 | 20 0 | 11 1000 | 21 0 | 72 2 | 10 0 | 20 0 | 40 1000 | 50 0 | 51 180 | 73 1 | 97 0",
        );
        const cw = hatchOf(
            "0 HATCH | 8 0 | 91 1 | 92 1 | 93 2 | 72 2 | 10 0 | 20 0 | 40 1000 | 50 180 | 51 360 | 73 0 | 72 1 | 10 1000 | 20 0 | 11 -1000 | 21 0 | 97 0",
        );
        const half = (Math.PI * 1000 * 1000) / 2;
        near(area(ccw, 0), half);
        near(area(cw, 0), half);
    });

    test("separate islands are separate regions; an island in a hole is filled again", () => {
        const square = (x: number, y: number, size: number) =>
            `92 2 | 72 0 | 73 1 | 93 4 | 10 ${x} | 20 ${y} | 10 ${x + size} | 20 ${y} | 10 ${x + size} | 20 ${y + size} | 10 ${x} | 20 ${y + size} | 97 0`;
        const hatch = hatchOf(
            `0 HATCH | 8 0 | 91 4 | ${square(0, 0, 100)} | ${square(10, 10, 80)} | ${square(30, 30, 40)} | ${square(500, 0, 50)}`,
        );
        expect(hatchRegions(hatch.loops)).toEqual([
            { outer: 0, holes: [1] },
            { outer: 2, holes: [] },
            { outer: 3, holes: [] },
        ]);
    });

    test("a HATCH with no boundary is still reported as unsupported", () => {
        const drawing = readDxf(withEntities("0 HATCH | 8 0 | 2 SOLID | 91 0"));
        expect(drawing.unsupported).toContain("HATCH");
    });
});
