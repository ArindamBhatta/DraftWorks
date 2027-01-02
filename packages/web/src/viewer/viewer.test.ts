import { I18n, type I18nKeys, type IApplication, UnitSetup, XYZ } from "@draftworks/core";
import { afterEach, expect, test } from "@rstest/core";
import { parseStartupParams } from "../startupParams";
import {
    angleBetween,
    aroundOrder,
    extentAlong,
    formatArea,
    formatDistance,
    formatFactor,
    formatScale,
    NO_SCALE,
    nextNumber,
    type Part,
    parseScale,
    parseWrittenMm,
    pathLength,
    pickMessage,
    pointsToMm,
    polygonArea,
    polygonPerimeter,
    reusableScales,
    type ScaleCheck,
    scaleFrom,
    textsInPick,
    typedScale,
} from "./measure";
import { firstChain, insideSegments, isSlanted, nearSegments, smallestAround } from "./objects";
import { pickedDistanceMm, tracedAreaMm2 } from "./units";
import { Viewer, type ViewerOptions } from "./viewer";

const xyz = (x: number, y: number) => new XYZ({ x, y, z: 0 });

afterEach(() => {
    document.body.replaceChildren();
    document.documentElement.classList.remove("dw-viewer");
});

test("mode is read only with host=civilsite", () => {
    expect(parseStartupParams("?host=civilsite&mode=view&url=a.dwg").mode).toBe("view");
    expect(parseStartupParams("?host=civilsite&mode=pick&url=a.dwg").mode).toBe("pick");
    expect(parseStartupParams("?host=civilsite&mode=bbs&url=a.dwg").mode).toBe("bbs");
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
        scale: { state: "notChecked", checks: [] },
        drawnAreaMm2: 2.25e6,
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

// ------------------------------------------------------------------ scale check

const check = (writtenMm: number, measuredMm: number): ScaleCheck => ({ writtenMm, measuredMm });

/** A w x h part as drawn, from (x, y), with the scale its checks give. */
function drawn(kind: "area" | "opening", w: number, h: number, checks: ScaleCheck[], x = 0, y = 0): Part {
    const points: [number, number][] = [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
    ];
    return {
        kind,
        name: `${kind} ${w}`,
        areaMm2: w * h,
        perimeterMm: 2 * (w + h),
        points,
        scale: scaleFrom(checks),
    };
}

test("a drawing at real size has factor 1, and within 0.5% is taken as 1", () => {
    expect(scaleFrom([check(6000, 6000), check(4500, 4500)])).toMatchObject({ state: "ok", factor: 1 });
    expect(scaleFrom([check(6000, 5980), check(4500, 4490)])).toMatchObject({ state: "ok", factor: 1 });
    expect(scaleFrom([check(1005, 1000)])).toMatchObject({ state: "ok", factor: 1 });
    expect(scaleFrom([check(1010, 1000)])).toMatchObject({ state: "ok", factor: 1.01 });
    const message = pickMessage([drawn("area", 6000, 4500, [check(6000, 6000), check(4500, 4500)])]);
    expect(message.areaMm2).toBe(27e6);
});

test("200 x 150 drawn, 6000 x 4500 written: factor 30, 27 m²", () => {
    const message = pickMessage([drawn("area", 200, 150, [check(6000, 200), check(4500, 150)])]);
    expect(message.areaMm2).toBe(27e6);
    expect(message.parts[0]).toMatchObject({
        areaMm2: 27e6,
        perimeterMm: 21000,
        drawnAreaMm2: 30000,
        scale: { state: "ok", factor: 30, checks: [check(6000, 200), check(4500, 150)] },
        points: [
            [0, 0],
            [6000, 0],
            [6000, 4500],
            [0, 4500],
        ],
    });
});

test("factors 50 and 40: not to scale, sent as drawn with no factor", () => {
    const message = pickMessage([drawn("area", 200, 150, [check(10000, 200), check(6000, 150)])]);
    expect(message.areaMm2).toBe(30000);
    expect(message.parts[0].scale).toEqual({
        state: "notToScale",
        checks: [check(10000, 200), check(6000, 150)],
    });
    expect(message.parts[0].drawnAreaMm2).toBe(30000);
});

test("two checks agree up to 0.5% apart, and are averaged", () => {
    const scale = scaleFrom([check(3000, 100), check(3012, 100)]);
    expect(scale?.state === "ok" && scale.factor).toBeCloseTo(30.06);
    expect(scaleFrom([check(3000, 100), check(3020, 100)])?.state).toBe("notToScale");
});

test("an enlarged detail has a factor below 1", () => {
    const message = pickMessage([drawn("area", 3000, 1500, [check(600, 3000), check(300, 1500)])]);
    expect(message.parts[0].scale).toMatchObject({ state: "ok", factor: 0.2 });
    expect(message.areaMm2).toBe(180000);
});

test("a file in metres read as mm has factor 1000", () => {
    const message = pickMessage([drawn("area", 6, 4.5, [check(6000, 6), check(4500, 4.5)])]);
    expect(message.parts[0]).toMatchObject({ areaMm2: 27e6, drawnAreaMm2: 27, scale: { factor: 1000 } });
});

test("parts keep their own factors, and the opening is taken off at its real size", () => {
    const plan = [check(6000, 200), check(4500, 150)];
    const message = pickMessage([
        drawn("area", 200, 150, plan),
        drawn("opening", 50, 50, plan, 10, 10),
        drawn("area", 3000, 1500, [check(600, 3000), check(300, 1500)], 5000),
        {
            kind: "beam",
            name: "Beam 1",
            lengthMm: 100,
            points: [
                [0, 0],
                [100, 0],
            ],
            scale: scaleFrom([check(3000, 100)]),
        },
    ]);
    expect(message.parts.map((p) => p.areaMm2)).toEqual([27e6, 2.25e6, 180000, undefined]);
    expect(message.areaMm2).toBe(27e6 - 2.25e6 + 180000);
    expect(message.lengthMm).toBe(3000);
    expect(message.parts[3].drawnLengthMm).toBe(100);
    expect(message.parts[3].drawnAreaMm2).toBeUndefined();
});

test("texts are found where they are drawn when the factor is 30", () => {
    const text = (content: string, x: number, y: number) => ({ content, point: [x, y] as const });
    const area = drawn("area", 200, 150, [check(6000, 200), check(4500, 150)], 1000, 1000);
    const beam: Part = {
        kind: "beam",
        name: "Beam 1",
        lengthMm: 200,
        points: [
            [1000, 2000],
            [1200, 2000],
        ],
        scale: scaleFrom([check(6000, 200)]),
    };
    const texts = [
        text("S1 150 THK", 1100, 1075),
        text("OTHER SHEET", 33000, 32000), // inside only if the points were scaled first
        text("B1 230X450", 1100, 2010),
        text("B2 230X600", 1100, 2100), // 3 m away at real size: another beam's
    ];
    expect(pickMessage([area, beam], texts).texts).toEqual(["S1 150 THK", "B1 230X450"]);
});

test("zero, negative and missing sizes give no scale", () => {
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(scaleFrom([check(bad, 100)])).toBeUndefined();
        expect(scaleFrom([check(100, bad)])).toBeUndefined();
    }
    expect(scaleFrom([])).toBeUndefined();
});

test("the written number is read as mm, thousands commas allowed", () => {
    expect(parseWrittenMm(" 6000 ")).toBe(6000);
    expect(parseWrittenMm("6,000")).toBe(6000);
    expect(parseWrittenMm("1,20,000")).toBe(120000);
    expect(parseWrittenMm("152.5")).toBe(152.5);
    for (const bad of ["", "0", "-5", "6,5", "abc", "6 m", "1e3"]) {
        expect(parseWrittenMm(bad)).toBeUndefined();
    }
});

test("the angle between two dimensions, whichever way they were tapped", () => {
    const o = [0, 0] as const;
    expect(angleBetween([o, [10, 0]], [o, [0, -5]])).toBeCloseTo(90);
    expect(angleBetween([o, [10, 0]], [o, [-7, 0]])).toBeCloseTo(0);
    expect(angleBetween([o, [10, 0]], [o, [-5, 5]])).toBeCloseTo(45);
});

test("a slab's size is taken along the checked dimension, so a turned slab is right", () => {
    const turned = [
        [0, 0],
        [4, 4],
        [2, 6],
        [-2, 2],
    ] as const;
    const [length, width] = extentAlong(turned, [
        [0, 0],
        [1, 1],
    ]);
    expect(length).toBeCloseTo(Math.hypot(4, 4));
    expect(width).toBeCloseTo(Math.hypot(2, 2));
});

test("a factor is shown short", () => {
    expect([1, 30, 0.2, 29.99999, 1000, 25400].map(formatFactor)).toEqual([
        "×1",
        "×30",
        "×0.2",
        "×30",
        "×1000",
        "×25400",
    ]);
});

test("a dimension slanted to what it measures is not offered for the check", () => {
    const flat = [xyz(0, 70), xyz(100, 70)] as const;
    expect(isSlanted(xyz(0, 0), xyz(100, 2), flat)).toBe(false);
    expect(isSlanted(xyz(0, 0), xyz(100, 100), flat)).toBe(true);
});

/** Pick mode with parts already in the list, and `trace` answering with these lines in turn. */
function pickWith(parts: Part[], lines: ([XYZ, XYZ] | "none")[], options: ViewerOptions = {}) {
    UnitSetup.configure({ baseUnit: "mm" });
    const sent: ReturnType<typeof pickMessage>[] = [];
    const channel = { postMessage: (m: string) => sent.push(JSON.parse(m)) };
    const viewer = new Viewer(app, "pick", channel, undefined, options);
    const visual = {
        context: { displayMesh: () => 1, removeMesh() {} },
        update() {},
        viewHandler: {},
        defaultEventHandler: {},
    };
    const rootNode = { firstChild: undefined };
    const moves: string[] = [];
    const cameraController = { centre: () => moves.push("centre"), fitContent: () => moves.push("fit") };
    const view = {
        document: { visual, modelManager: { rootNode, layers: [] } },
        cameraController,
        update() {},
    };
    Object.defineProperty(viewer, "view", { value: view });
    viewer.trace = async (request) => {
        const line = lines.shift();
        if (line !== "none") return line && { points: [...line] };
        const tracer = { cancel() {} } as Parameters<NonNullable<typeof request.extra>>[0];
        request.extra?.(tracer)[0].click();
        return undefined;
    };
    const area = viewer.area as unknown as { entries: object[]; render(): void };
    for (const part of parts) {
        const outline = part.points.flatMap(([x, y]) => [x, y, 0]);
        area.entries.push({ part, outline, overlay: { clear() {} } });
    }
    area.render();

    const settle = () => new Promise((r) => setTimeout(r));
    const tap = async (key: I18nKeys) => {
        const label = I18n.translate(key);
        const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
            (x) => x.textContent === label,
        );
        if (!b) throw new Error(`no button "${label}" in: ${document.body.textContent}`);
        b.click();
        await settle();
    };
    const write = async (value: string) => {
        const input = document.querySelector<HTMLInputElement>(".dw-input")!;
        expect(input.value).toBe("");
        input.value = value;
        await tap("civilsite.scale.ok");
    };
    const states = () => [...document.querySelectorAll(".dw-scale")].map((s) => s.textContent);
    const add = (part: Part) => {
        const outline = part.points.flatMap(([x, y]) => [x, y, 0]);
        area.entries.push({ part, outline, overlay: { clear() {} } });
        area.render();
    };
    return { viewer, visual, moves, sent, tap, write, states, add };
}

const across: [XYZ, XYZ] = [xyz(0, 0), xyz(200, 0)];
const up: [XYZ, XYZ] = [xyz(0, 0), xyz(0, 150)];
const unchecked = (name: string) => ({ ...drawn("area", 200, 150, []), name });

test("Use this area checks both directions, then sends the real size for all parts", async () => {
    const { sent, tap, write, states } = pickWith(
        [unchecked("Area 1"), unchecked("Area 2")],
        // The second is not across the first, so it is asked again.
        [across, across, up],
    );
    await tap("civilsite.pick.use");
    await write("6000");
    await write("4500");
    expect(document.querySelector(".dw-bottom")!.textContent).toContain("civilsite.scale.isReal");
    await tap("civilsite.scale.yes");
    expect(sent).toHaveLength(0);
    await tap("civilsite.scale.all");
    expect(sent).toHaveLength(1);
    expect(sent[0].areaMm2).toBe(54e6);
    expect(states()).toEqual(["×30", "×30"]);

    // Tapping a state clears it, so it is checked again.
    document.querySelector<HTMLElement>(".dw-scale")!.click();
    expect(states()).toEqual(["×30"]);
});

test("a bad number keeps the question open; not to scale can still be sent", async () => {
    const { sent, tap, write, states } = pickWith([unchecked("Area 1")], [across, up]);
    await tap("civilsite.pick.use");
    await write("0");
    document.querySelector<HTMLInputElement>(".dw-input")!.value = "";
    await write("10000");
    await write("6000");
    await tap("civilsite.scale.sendAnyway");
    expect(sent[0].parts[0].scale.state).toBe("notToScale");
    expect(sent[0].areaMm2).toBe(30000);
    expect(states()).toEqual([I18n.translate("civilsite.scale.notToScale")]);
});

test("No dimension here sends the part not checked; Cancel sends nothing", async () => {
    const none = pickWith([unchecked("Area 1")], ["none"]);
    await none.tap("civilsite.pick.use");
    expect(none.sent[0].parts[0].scale).toEqual({ state: "notChecked", checks: [] });
    document.body.replaceChildren();

    const cancelled = pickWith([unchecked("Area 1")], [across]);
    await cancelled.tap("civilsite.pick.use");
    await cancelled.tap("civilsite.cancel");
    expect(cancelled.sent).toHaveLength(0);
    expect(cancelled.states()).toEqual([]);
});

test("a beam's one check is reused for beams, never for areas", async () => {
    const beam = (name: string): Part => ({
        kind: "beam",
        name,
        lengthMm: 200,
        points: [
            [0, 0],
            [200, 0],
        ],
    });
    const { sent, tap, write } = pickWith(
        [beam("Beam 1"), beam("Beam 2"), unchecked("Area 1")],
        // `up` is not along the beam, so it is asked again; the area then has no dimension.
        [up, across, "none"],
    );
    await tap("civilsite.pick.use");
    await write("6000");
    await tap("civilsite.scale.yes");
    await tap("civilsite.scale.all");
    expect(sent[0].lengthMm).toBe(12000);
    expect(sent[0].parts.map((p) => p.scale.state)).toEqual(["ok", "ok", "notChecked"]);
});

// Checked a second time, the same view gives a hair more than 30: what must not happen.
const plan30 = [check(6001, 200), check(4501, 150)];

test("two touching areas with a copied factor still share their corners", async () => {
    const left = drawn("area", 200.123, 150.457, [], 1234.567, 89.01);
    const right = drawn("area", 77.7, 150.457, [], 1234.567 + 200.123, 89.01);
    const { sent, tap } = pickWith(
        [
            { ...left, name: "Area 1", scale: scaleFrom(plan30) },
            { ...right, name: "Area 2" },
        ],
        [],
    );
    await tap("civilsite.pick.use");
    await tap("civilsite.scale.yes");
    const [a, b] = sent[0].parts;
    expect(b.scale).toEqual(a.scale);
    expect(b.points[0]).toEqual(a.points[1]);
    expect(b.points[3]).toEqual(a.points[2]);
});

test("an area added after the first check gets exactly the same factor and checks", async () => {
    const { sent, tap, write, add } = pickWith([unchecked("Area 1")], [across, up]);
    await tap("civilsite.pick.use");
    await write("6001");
    await write("4501");
    await tap("civilsite.scale.yes");
    expect(sent).toHaveLength(1);

    add(unchecked("Area 2"));
    await tap("civilsite.pick.use");
    expect(sent).toHaveLength(1); // asked, not assumed
    await tap("civilsite.scale.yes");
    expect(sent[1].parts[0].scale).toMatchObject({ state: "ok", checks: plan30 });
    expect(sent[1].parts[1].scale).toEqual(sent[1].parts[0].scale);
});

test("an opening on the area's edge, with the copied factor, still lies on it", async () => {
    const area = { ...drawn("area", 200.123, 150, [], 10.5, 20.25), scale: scaleFrom(plan30) };
    const opening = drawn("opening", 50, 40, [], 60.77, 20.25);
    const { sent, tap } = pickWith([area, opening], []);
    await tap("civilsite.pick.use");
    await tap("civilsite.scale.yes");
    const [a, o] = sent[0].parts;
    const edgeY = a.points[0][1];
    expect(a.points[1][1]).toBe(edgeY);
    expect([o.points[0][1], o.points[1][1]]).toEqual([edgeY, edgeY]);
    expect(o.points[0][0]).toBeGreaterThan(a.points[0][0]);
    expect(o.points[1][0]).toBeLessThan(a.points[1][0]);
});

test("each different factor is offered once; a beam's check only to beams", async () => {
    const plan = { ...unchecked("Area 1"), scale: scaleFrom(plan30) };
    const same = { ...unchecked("Area 2"), scale: plan.scale };
    const detail = { ...unchecked("Area 3"), scale: scaleFrom([check(600, 3000)]) };
    const beam: Part = { kind: "beam", name: "Beam 1", points: [], scale: scaleFrom([check(500, 10)]) };
    const bad = { ...unchecked("Area 4"), scale: scaleFrom([check(50, 1), check(40, 1)]) };
    const parts = [plan, same, detail, beam, bad];
    const names = (part: Part) => reusableScales(part, parts).map((r) => r.name);
    expect(names(unchecked("Area 5"))).toEqual(["Area 1", "Area 3"]);
    expect(names({ kind: "beam", name: "Beam 2", points: [] })).toEqual(["Area 1", "Area 3", "Beam 1"]);

    // The engineer picks the second one listed.
    const { sent } = pickWith([plan, detail, unchecked("Area 5")], []);
    const button = (text: string) =>
        [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) =>
            b.textContent?.startsWith(text),
        );
    button(I18n.translate("civilsite.pick.use"))[0].click();
    await new Promise((r) => setTimeout(r));
    const choices = document.querySelectorAll<HTMLButtonElement>(".dw-bottom button");
    expect(choices).toHaveLength(4); // two scales, Check again, Cancel
    choices[1].click();
    await new Promise((r) => setTimeout(r));
    expect(sent[0].parts[2].scale).toMatchObject({ state: "ok", factor: 0.2 });
});

test("Check again at the copy question checks that part itself", async () => {
    const { sent, tap, write } = pickWith(
        [{ ...unchecked("Area 1"), scale: scaleFrom(plan30) }, unchecked("Area 2")],
        [across, up],
    );
    await tap("civilsite.pick.use");
    await tap("civilsite.scale.again");
    await write("200");
    await write("150");
    await tap("civilsite.scale.yes");
    expect(sent[0].parts[1].scale).toMatchObject({ state: "ok", factor: 1 });
});

// ------------------------------------------------------------------ scale=ask

test("scale=ask is read only with host=civilsite", () => {
    expect(parseStartupParams("?host=civilsite&mode=bbs&scale=ask&url=a.dwg").askScale).toBe(true);
    expect(parseStartupParams("?host=civilsite&mode=bbs&url=a.dwg").askScale).toBe(false);
    expect(parseStartupParams("?scale=ask&url=a.dwg").askScale).toBe(false);
});

test("a scale is read as a number or a ratio, and nothing else", () => {
    expect(["50", " 1:50 ", "1 : 50", "1:12.5", "2:1", "1"].map(parseScale)).toEqual([
        50, 50, 50, 12.5, 0.5, 1,
    ]);
    for (const bad of ["", "0", "1:0", "0:50", "-50", "1/50", "abc", "1:", "NTS", "1:1,000"]) {
        expect(parseScale(bad)).toBeUndefined();
    }
    expect([50, 12.5, 1, 0.5].map(formatScale)).toEqual(["1 : 50", "1 : 12.5", "1 : 1", "2 : 1"]);
});

const ask: ViewerOptions = { civilSite: true, askScale: true };
const question = () => document.querySelector(".dw-bottom")?.textContent ?? "";
const typeScale = (value: string) => {
    document.querySelector<HTMLInputElement>(".dw-input")!.value = value;
};

test("no scale: asked once, then the area goes as drawn with nothing more asked", async () => {
    const { viewer, sent, tap, add } = pickWith([], [], ask);
    viewer.area.start();
    expect(question()).toContain(I18n.translate("civilsite.scale.has"));
    await tap("civilsite.scale.no");
    expect(question()).toBe("");
    add({ ...drawn("area", 6000, 4500, []), name: "Area 1", scale: NO_SCALE });
    await tap("civilsite.pick.use");
    expect(sent).toHaveLength(1);
    expect(sent[0].areaMm2).toBe(27e6);
    expect(sent[0].parts[0].scale).toEqual({ state: "ok", factor: 1, checks: [], source: "none" });
});

test("1 : 50: the real size is shown and confirmed before it is sent", async () => {
    const { viewer, sent, tap } = pickWith([unchecked("Area 1")], [], ask);
    viewer.area.start();
    await tap("civilsite.scale.yes");
    typeScale("abc");
    await tap("civilsite.scale.ok");
    expect(document.querySelector(".dw-input")).not.toBeNull(); // still asking
    typeScale("1:50");
    await tap("civilsite.scale.ok");
    expect(viewer.area.factor).toBe(50);

    // 200 x 150 drawn.
    await tap("civilsite.pick.use");
    expect(sent).toHaveLength(0);
    expect(question()).toContain("10.00 m × 7.50 m, 75.00 m²");
    await tap("civilsite.scale.yes");
    expect(sent[0].areaMm2).toBe(75e6);
    expect(sent[0].parts[0]).toMatchObject({
        drawnAreaMm2: 30000,
        scale: { state: "ok", factor: 50, checks: [], source: "typed" },
    });
});

test("not the real size: the scale is typed again and shown again", async () => {
    const { viewer, sent, tap } = pickWith([unchecked("Area 1")], [], ask);
    viewer.area.start();
    await tap("civilsite.scale.yes");
    typeScale("50");
    await tap("civilsite.scale.ok");
    await tap("civilsite.pick.use");
    await tap("civilsite.scale.noChange");
    typeScale("30");
    await tap("civilsite.scale.ok");
    expect(question()).toContain("6.00 m × 4.50 m, 27.00 m²");
    await tap("civilsite.cancel");
    expect(sent).toHaveLength(0);

    // Or it has none after all: Back, No, and it goes as drawn.
    await tap("civilsite.pick.use");
    await tap("civilsite.scale.noChange");
    await tap("civilsite.scale.back");
    await tap("civilsite.scale.no");
    expect(sent[0].areaMm2).toBe(30000);
});

test("Change scales what is already picked; Cancel keeps the scale", async () => {
    const { viewer, tap } = pickWith([unchecked("Area 1")], [], ask);
    viewer.area.start();
    await tap("civilsite.scale.no");
    const list = () => document.querySelector(".dw-list")!.textContent;
    expect(list()).toContain(I18n.translate("civilsite.scale.noScale"));
    await tap("civilsite.scale.change");
    await tap("civilsite.cancel");
    expect(viewer.area.factor).toBe(1);
    await tap("civilsite.scale.change");
    await tap("civilsite.scale.yes");
    typeScale("30");
    await tap("civilsite.scale.ok");
    expect(list()).toContain("6.00 m × 4.50 m");
});

test("one finger moves the drawing while its scale is asked, not while a tool runs", async () => {
    const { viewer, visual, tap } = pickWith([], [], ask);
    const handler = visual.viewHandler as { panMode?: boolean };
    viewer.area.start();
    expect(handler.panMode).toBe(true);
    await tap("civilsite.scale.no");
    await viewer.run(async () => expect(handler.panMode).toBe(false));
    expect(handler.panMode).toBe(true);
});

test("the biggest area is the one shown for confirming", async () => {
    const small = { ...drawn("area", 20, 15, []), name: "Area 1", scale: typedScale(50) };
    const big = { ...unchecked("Area 2"), scale: typedScale(50) };
    const { viewer, tap } = pickWith([small, big], [], ask);
    viewer.area.start();
    await tap("civilsite.scale.yes");
    typeScale("50");
    await tap("civilsite.scale.ok");
    await tap("civilsite.pick.use");
    expect(question()).toContain("Area 2: 10.00 m × 7.50 m");
});

test("the Centre button is CivilSite's only, and stays while a tool runs", async () => {
    new Viewer(app, "view", undefined);
    expect(document.querySelector(".dw-centre")).toBeNull();
    document.body.replaceChildren();

    const { viewer, moves, tap } = pickWith([], [], ask);
    await viewer.run(async () => {
        expect(document.querySelector<HTMLElement>(".dw-chips")!.style.display).toBe("none");
        await tap("civilsite.centre");
    });
    expect(moves).toEqual(["centre"]);
});

test("four corners tapped crosswise are put in order round the area", () => {
    const [a, b, c, d] = [
        [0, 0],
        [6000, 0],
        [6000, 4000],
        [0, 4000],
    ] as const;
    for (const tapped of [
        [a, b, c, d],
        [a, b, d, c],
        [a, c, b, d],
        [a, c, d, b],
        [c, a, b, d],
    ]) {
        const order = aroundOrder(tapped)!;
        expect(polygonArea(order.map((i) => tapped[i]))).toBe(24e6);
    }
});

test("more corners whose lines cross are not guessed at; an L-shape is left alone", () => {
    const l = [
        [0, 0],
        [6, 0],
        [6, 2],
        [2, 2],
        [2, 4],
        [0, 4],
    ] as const;
    expect(aroundOrder(l)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(aroundOrder([l[0], l[2], l[1], l[3], l[4], l[5]])).toBeUndefined();
    expect(aroundOrder(l.slice(0, 3))).toEqual([0, 1, 2]);
});
