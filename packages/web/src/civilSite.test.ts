import { type IApplication, type IShape, Result, ShapeTypes, UnitSetup } from "@draftworks/core";
import { expect, test } from "@rstest/core";
import { civilSiteChannel, measureShapes, openForHost } from "./civilSite";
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

test("the channel is only for CivilSite, and only when the app gave it", () => {
    expect(parseStartupParams("?host=civilsite&url=a.dwg").host).toBe("civilsite");
    expect(civilSiteChannel("civilsite")).toBeUndefined();
    const channel = { postMessage() {} };
    (globalThis as { CivilSite?: unknown }).CivilSite = channel;
    expect(civilSiteChannel("civilsite")).toBe(channel);
    expect(civilSiteChannel(undefined)).toBeUndefined();
    delete (globalThis as { CivilSite?: unknown }).CivilSite;
});

// An app whose importer adds `adds` nodes to the drawing it is given, from a file in `unit`.
function fakeApp(adds: number, unit?: string) {
    const opened: string[] = [];
    let nodes = 0;
    const document = { modelManager: { rootNode: { size: () => nodes } } };
    const app = {
        newDocument: async (name: string) => {
            opened.push(name);
            nodes = 0;
            return document;
        },
        dataExchange: {
            lastImportUnit: unit,
            import: async () => {
                nodes += adds;
            },
        },
        activeView: { cameraController: { fitContent() {} } },
    } as unknown as IApplication;
    return { app, opened };
}

async function openWith(adds: number, response: Response | Error, unit?: string, first?: () => object) {
    const sent: unknown[] = [];
    const { app, opened } = fakeApp(adds, unit);
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
        if (response instanceof Error) throw response;
        return response;
    }) as typeof fetch;
    try {
        await openForHost(
            app,
            "https://x.supabase.co/storage/v1/object/sign/drawings/p1/d7.dwg?token=t",
            { postMessage: (m) => sent.push(JSON.parse(m)) },
            first,
        );
    } finally {
        globalThis.fetch = realFetch;
    }
    return { sent, opened };
}

test("the app's drawing opens in a new drawing named after the file, and says so", async () => {
    const { sent, opened } = await openWith(3, new Response("dwg bytes"));
    expect(opened).toEqual(["d7.dwg"]);
    expect(sent).toEqual([{ type: "opened" }]);
});

test("in bbs mode the words go just before opened, and never for a file that failed", async () => {
    const words = () => ({ type: "words", words: [], more: false });
    const { sent } = await openWith(3, new Response("dwg bytes"), undefined, words);
    expect(sent).toEqual([{ type: "words", words: [], more: false }, { type: "opened" }]);
    const bad = await openWith(0, new Response("not a drawing"), undefined, words);
    expect(bad.sent).toEqual([{ type: "failed", reason: "nothing could be read from the file" }]);
});

test("a download that fails, or a file nothing can be read from, is reported as failed", async () => {
    const notFound = await openWith(3, new Response("", { status: 404 }));
    expect(notFound.sent).toEqual([{ type: "failed", reason: "download failed: 404" }]);
    expect(notFound.opened).toEqual([]);

    const offline = await openWith(3, new Error("Failed to fetch"));
    expect(offline.sent).toEqual([{ type: "failed", reason: "Failed to fetch" }]);

    const unreadable = await openWith(0, new Response("not a drawing"));
    expect(unreadable.sent).toEqual([{ type: "failed", reason: "nothing could be read from the file" }]);
});

test("the drawing unit comes from the file, and a unitless file is taken as mm", async () => {
    UnitSetup.configure({ baseUnit: "in" });
    await openWith(3, new Response("dwg bytes"), "m");
    expect(UnitSetup.millimetresPerUnit()).toBeCloseTo(1000);

    UnitSetup.configure({ baseUnit: "in" });
    await openWith(3, new Response("dwg bytes"));
    expect(UnitSetup.millimetresPerUnit()).toBeCloseTo(1);
});
