import { type IApplication, UnitSetup, XYZ } from "@draftworks/core";
import { afterEach, expect, test } from "@rstest/core";
import { parseStartupParams } from "../startupParams";
import { formatArea, formatDistance, type Part, pickMessage, pointsToMm, polygonArea } from "./measure";
import { pickedDistanceMm, tracedAreaMm2 } from "./units";
import { Viewer } from "./viewer";

const xyz = (x: number, y: number) => new XYZ({ x, y, z: 0 });

afterEach(() => {
    document.body.replaceChildren();
    document.documentElement.classList.remove("dw-viewer");
});

test("mode is read only with host=civilsite", () => {
    expect(parseStartupParams("?host=civilsite&mode=view&url=a.dwg").mode).toBe("view");
    expect(parseStartupParams("?host=civilsite&mode=pick&url=a.dwg").mode).toBe("pick");
    expect(parseStartupParams("?host=civilsite&url=a.dwg").mode).toBeUndefined();
    expect(parseStartupParams("?host=civilsite&mode=edit&url=a.dwg").mode).toBeUndefined();
    // The laptop link has no viewer.
    expect(parseStartupParams("?mode=view&url=a.dwg").mode).toBeUndefined();
});

// Just enough of an app for the viewer to mount: no drawing open yet.
const app = { activeView: undefined } as unknown as IApplication;

test("the pour area button shows only in mode=pick", () => {
    new Viewer(app, "view", undefined);
    expect(document.querySelector(".dw-start")).toBeNull();
    expect(document.querySelector(".dw-toolbar")).not.toBeNull();
    document.body.replaceChildren();

    new Viewer(app, "pick", undefined);
    expect(document.querySelector(".dw-start")).not.toBeNull();
    expect(document.documentElement.classList.contains("dw-viewer")).toBe(true);
});

test("measure distance gives mm for a known line, whatever the drawing unit", () => {
    UnitSetup.configure({ baseUnit: "mm" });
    expect(pickedDistanceMm(xyz(0, 0), xyz(4500, 0))).toBeCloseTo(4500);
    UnitSetup.configure({ baseUnit: "m" });
    expect(pickedDistanceMm(xyz(1, 1), xyz(4, 5))).toBeCloseTo(5000);
    expect(formatDistance(4500)).toBe("4500 mm (4.50 m)");
});

test("a traced 6000 x 4000 mm rectangle is 24 m², in any corner order", () => {
    UnitSetup.configure({ baseUnit: "mm" });
    const corners = [xyz(0, 0), xyz(6000, 0), xyz(6000, 4000), xyz(0, 4000)];
    expect(tracedAreaMm2(corners)).toBeCloseTo(24e6);
    expect(tracedAreaMm2([...corners].reverse())).toBeCloseTo(24e6);
    expect(formatArea(tracedAreaMm2(corners))).toBe("24.00 m²");

    // The same slab drawn in metres.
    UnitSetup.configure({ baseUnit: "m" });
    expect(tracedAreaMm2([xyz(0, 0), xyz(6, 0), xyz(6, 4), xyz(0, 4)])).toBeCloseTo(24e6);
});

test("an L-shaped slab is measured correctly (not its bounding box)", () => {
    const l = [
        [0, 0],
        [6000, 0],
        [6000, 2000],
        [2000, 2000],
        [2000, 4000],
        [0, 4000],
    ] as const;
    expect(polygonArea(l)).toBe(6000 * 2000 + 2000 * 2000);
});

test("the pick message nets openings off the areas and sums the beams", () => {
    const rect = (w: number, h: number) =>
        pointsToMm(
            [
                [0, 0],
                [w, 0],
                [w, h],
                [0, h],
            ],
            1,
        );
    const parts: Part[] = [
        { kind: "area", name: "Area 1", areaMm2: polygonArea(rect(6000, 4000)), points: rect(6000, 4000) },
        {
            kind: "opening",
            name: "Opening 1",
            areaMm2: polygonArea(rect(1500, 1500)),
            points: rect(1500, 1500),
        },
        {
            kind: "beam",
            name: "Beam 1",
            lengthMm: 6000,
            points: [
                [0, 0],
                [6000, 0],
            ],
        },
    ];
    const message = pickMessage(parts);
    expect(message.type).toBe("pick");
    expect(message.areaMm2).toBe(24e6 - 2.25e6);
    expect(message.lengthMm).toBe(6000);
    expect(message.count).toBe(3);
    expect(message.parts.map((p) => p.kind)).toEqual(["area", "opening", "beam"]);
    expect(message.parts[1]).toEqual({
        kind: "opening",
        name: "Opening 1",
        areaMm2: 2.25e6,
        points: rect(1500, 1500),
    });
    // What the old CivilSite reads is still there, under the same names.
    expect(JSON.parse(JSON.stringify(message))).toMatchObject({ areaMm2: 21.75e6, lengthMm: 6000, count: 3 });
});
