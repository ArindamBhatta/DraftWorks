import { I18n, type I18nKeys, type IApplication, UnitSetup, XYZ } from "@draftworks/core";
import { afterEach, expect, test } from "@rstest/core";
import { parseStartupParams } from "../startupParams";
import {
    formatArea,
    formatDistance,
    nextNumber,
    type Part,
    pathLength,
    pickMessage,
    pointsToMm,
    polygonArea,
    polygonPerimeter,
    textsInPick,
} from "./measure";
import { firstChain, insideSegments, nearSegments, smallestAround } from "./objects";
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

const chips = () => [...document.querySelectorAll<HTMLButtonElement>(".dw-chips button")];
const text = (keys: I18nKeys[]) => keys.map((k) => I18n.translate(k));

test("four chips along the bottom: Measure, View, Area, Open", () => {
    new Viewer(app, "view", undefined, () => {});
    expect(chips().map((c) => c.textContent)).toEqual(
        text(["phone.chip.measure", "phone.chip.view", "phone.chip.area", "phone.chip.open"]),
    );
    expect(document.documentElement.classList.contains("dw-viewer")).toBe(true);
    document.body.replaceChildren();

    // With nothing to open a file with, there is no Open chip.
    new Viewer(app, "pick", undefined);
    expect(chips()).toHaveLength(3);
});

test("the Measure chip opens a sheet of the five measuring tools", () => {
    new Viewer(app, "view", undefined);
    chips()[0].click();
    const tools = [...document.querySelectorAll(".dw-tools .dw-tool-name")].map((t) => t.textContent);
    expect(tools).toEqual(
        text([
            "phone.dim.linear",
            "phone.dim.aligned",
            "phone.dim.object",
            "phone.dim.radius",
            "phone.dim.pline",
        ]),
    );
    // Tapping the dimmed plan closes it.
    document.querySelector<HTMLElement>(".dw-backdrop")!.click();
    expect(document.querySelector(".dw-tools")).toBeNull();
});

test("the View chip offers Fit and Pan", () => {
    new Viewer(app, "view", undefined);
    chips()[1].click();
    const tools = [...document.querySelectorAll(".dw-tools .dw-tool-name")].map((t) => t.textContent);
    expect(tools).toEqual(text(["civilsite.fit", "phone.view.pan"]));
});

test("the Area chip opens the AREA panel; only pick mode can send it or add beams", () => {
    const panelButtons = () =>
        [...document.querySelectorAll<HTMLElement>(".dw-panel button")].map((b) => b.textContent);
    new Viewer(app, "view", undefined);
    const panel = document.querySelector<HTMLElement>(".dw-panel")!;
    expect(panel.style.display).toBe("none");
    chips()[2].click();
    expect(panel.style.display).toBe("");
    expect(panelButtons()).toEqual(
        expect.arrayContaining(
            text([
                "phone.area.add",
                "phone.area.subtract",
                "phone.area.corners",
                "phone.area.object",
                "phone.area.hatch",
            ]),
        ),
    );
    expect(panelButtons()).not.toContain(I18n.translate("civilsite.pick.use"));
    expect(panelButtons()).not.toContain(I18n.translate("phone.area.beam"));
    chips()[2].click();
    expect(panel.style.display).toBe("none");
    document.body.replaceChildren();

    new Viewer(app, "pick", undefined);
    chips()[2].click();
    expect(panelButtons()).toContain(I18n.translate("civilsite.pick.use"));
    expect(panelButtons()).toContain(I18n.translate("phone.area.beam"));
});

test("Add and Subtract are one toggle", () => {
    new Viewer(app, "view", undefined);
    const [add, subtract] = document.querySelectorAll<HTMLButtonElement>(".dw-mode button");
    expect(add.classList.contains("dw-on")).toBe(true);
    subtract.click();
    expect(add.classList.contains("dw-on")).toBe(false);
    expect(subtract.classList.contains("dw-on")).toBe(true);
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

test("the pick takes the texts inside its slab and beside its beams", () => {
    const parts: Part[] = [
        {
            kind: "area",
            name: "Area 1",
            points: [
                [0, 0],
                [6000, 0],
                [6000, 4000],
                [0, 4000],
            ],
        },
        {
            kind: "opening",
            name: "Opening 1",
            points: [
                [4000, 1000],
                [5000, 1000],
                [5000, 2000],
                [4000, 2000],
            ],
        },
        {
            kind: "beam",
            name: "Beam 1",
            points: [
                [0, 0],
                [6000, 0],
            ],
        },
    ];
    const text = (content: string, x: number, y: number) => ({ content, point: [x, y] as const });
    const texts = [
        text("S1\n150 THK", 2000, 2000),
        text("B1 230X450", 3000, -300),
        text("B1 230X450", 1000, 200),
        text("LIFT", 4500, 1500),
        text("S2 125 THK", 9000, 2000),
        text("N".repeat(101), 1000, 1000),
        text("  ", 1000, 1000),
    ];
    expect(textsInPick(texts, parts)).toEqual(["S1 150 THK", "B1 230X450"]);
    expect(pickMessage(parts, texts).texts).toEqual(["S1 150 THK", "B1 230X450"]);
    expect(pickMessage(parts).texts).toEqual([]);
});

test("a hatch part says where it came from, and its perimeter goes along", () => {
    const square = pointsToMm(
        [
            [0, 0],
            [3000, 0],
            [3000, 3000],
            [0, 3000],
        ],
        1,
    );
    const message = pickMessage([
        {
            kind: "area",
            name: "Cast 1",
            source: "hatch",
            areaMm2: 9e6,
            perimeterMm: polygonPerimeter(square),
            points: square,
        },
    ]);
    expect(message.parts[0]).toMatchObject({ source: "hatch", areaMm2: 9e6, perimeterMm: 12000 });
});

test("names count up per label, whatever was added or subtracted", () => {
    const part = (name: string, kind: Part["kind"]): Part => ({ kind, name, points: [] });
    expect(
        nextNumber([part("Cast 1", "area"), part("Cast 3", "opening"), part("Area 7", "area")], "Cast"),
    ).toBe(4);
    expect(nextNumber([], "Area")).toBe(1);
});

test("a wall traced as a path sums its segments", () => {
    expect(
        pathLength([
            [0, 0],
            [10000, 0],
            [10000, 20000],
            [20000, 20000],
        ]),
    ).toBe(40000);
});

// A 10 x 10 room with a 2 x 2 hole, as loose segments in no particular order.
const box = (x: number, y: number, s: number) => [
    x,
    y,
    x + s,
    y,
    x + s,
    y,
    x + s,
    y + s,
    x + s,
    y + s,
    x,
    y + s,
    x,
    y + s,
    x,
    y,
];
const room = [...box(0, 0, 10), ...box(4, 4, 2)];

test("inside a shape with a hole, by even-odd over loose segments", () => {
    expect(insideSegments(room, 1, 1)).toBe(true);
    expect(insideSegments(room, 5, 5)).toBe(false); // in the hole
    expect(insideSegments(room, 11, 5)).toBe(false);
    expect(nearSegments(room, 10.2, 5, 0.5)).toBe(true);
    expect(nearSegments(room, 12, 5, 0.5)).toBe(false);
});

test("a tap picks the smallest closed shape around it, as AREA's innermost boundary", () => {
    const slab = { item: "slab", segments: box(0, 0, 100), area: 10000 };
    const roomA = { item: "room", segments: box(10, 10, 20), area: 400 };
    expect(smallestAround([slab, roomA], 15, 15, 1)?.item).toBe("room");
    expect(smallestAround([slab, roomA], 50, 50, 1)?.item).toBe("slab");
    // On the room's outline counts as the room.
    expect(smallestAround([slab, roomA], 30.5, 20, 1)?.item).toBe("room");
    expect(smallestAround([slab, roomA], 200, 200, 1)).toBeUndefined();
});

test("a part's outline is the first connected chain of its segments", () => {
    expect(firstChain(box(0, 0, 2))).toEqual([
        [0, 0],
        [2, 0],
        [2, 2],
        [0, 2],
    ]);
});
