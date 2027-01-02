import { fileNameFromUrl } from "@draftworks/app";
import {
    type IApplication,
    type IEdge,
    type IFace,
    type IShape,
    type IWire,
    ShapeTypes,
    Transaction,
    UnitSetup,
    type XYZ,
} from "@draftworks/core";

/**
 * CivilSite (the site engineers' Android app) opens DraftWorks in a WebView with
 * `?host=civilsite&mode=view|pick|bbs|check&scale=ask&url=<drawing>` (see startupParams.ts). The app adds a
 * JavaScript channel named `CivilSite`; DraftWorks answers through it. Messages (JSON
 * strings):
 *
 * - `{ "type": "opened" }` - the drawing is on screen. Sent again when the engineer
 *   opens another drawing from the phone with the Open chip (`mode=view` only).
 * - `{ "type": "failed", "reason": string }` - it could not be opened; the app shows an error.
 * - `{ "type": "pick", "areaMm2", "lengthMm", "count", "parts", "texts" }` - sent from pick mode
 *   by "Use this area": the net area (areas minus openings), the summed beam length, how
 *   many parts were added, and each part with its own size and its points in mm. A
 *   part's `source` says how it was picked (`corners`, `object`, or `hatch` - concrete
 *   already cast), and closed parts carry `perimeterMm`. See viewer/measure.ts,
 *   pickMessage. `texts` are the drawing's own words inside the picked areas and beside
 *   the beams ("S1 150 THK", "B1 230X450"), so the app can read sizes.
 *
 *   Each part also carries its scale check against written dimensions:
 *   `"scale": { "state", "factor", "checks": [{ "writtenMm", "measuredMm" }, ...] }`.
 *   - `ok`: `factor` is real size / drawn size, and the part's sizes and points are already
 *     multiplied by it. `factor` is only there in this state.
 *   - `notToScale`: the two directions disagree, so the size is wrong. Sent as drawn.
 *   - `notChecked`: there was no dimension to check against. Sent as drawn.
 *   With `scale=ask` no dimension is checked: the engineer says the drawing's scale before
 *   picking. It is then always `ok` with no `checks`, and `"source"` says why: `typed` - the
 *   engineer gave it, 1 : 50 is factor 50 - or `none` - it has none, factor 1.
 *   `drawnAreaMm2` (areas and openings) or `drawnLengthMm` (beams) is the size before
 *   correction. The top-level `areaMm2` and `lengthMm` sum the parts as sent, so they are
 *   only real sizes when every part is `ok`. Points are multiplied from the drawing's
 *   origin: parts with different factors do not line up with each other.
 * - `{ "type": "words", "words": [{ "t", "x", "y", "w", "h", "r" }, ...], "more": boolean }` -
 *   only in `mode=bbs`, and always just before `opened`: every line of text on the
 *   drawing with its place in mm as drawn, so the app can tell a structural sheet from an
 *   architectural one, count the marks in an area and read a schedule. An `opened` with no
 *   `words` before it means this DraftWorks is older than `mode=bbs`. See viewer/words.ts.
 *   `pick` is sent in this mode too, unchanged.
 * - `{ "type": "ready" }` - only in `mode=check`, which has no `url`: DraftWorks is up, and
 *   the app may hand over its file through `window.CivilSiteFile` (see handedFile.ts).
 *   `words` and `opened`, or `failed`, answer it as above, but the drawing is only read for
 *   its words and never shown. No `ready` means this DraftWorks is older than `mode=check`.
 */
export interface HostChannel {
    postMessage(message: string): void;
}

export interface Measure {
    areaMm2: number;
    lengthMm: number;
    count: number;
}

export function civilSiteChannel(host: string | undefined): HostChannel | undefined {
    if (host !== "civilsite") return undefined;
    return (globalThis as { CivilSite?: HostChannel }).CivilSite;
}

/** Closed shapes count by area, open ones by length. Sizes come in drawing units. */
export function measureShapes(shapes: IShape[], mmPerUnit: number): Measure {
    let area = 0;
    let length = 0;
    const edgesLength = (edges: IShape[]) => edges.reduce((sum, e) => sum + (e as IEdge).length(), 0);

    const visit = (shape: IShape) => {
        switch (shape.shapeType) {
            case ShapeTypes.face:
                area += (shape as IFace).area();
                return;
            case ShapeTypes.edge:
                length += (shape as IEdge).length();
                return;
            case ShapeTypes.wire: {
                const wire = shape as IWire;
                const face = wire.isClosed() ? wire.toFace() : undefined;
                if (face?.isOk) {
                    area += face.value.area();
                    face.value.dispose();
                } else {
                    length += edgesLength(wire.edgeLoop());
                }
                return;
            }
            default: {
                // A compound (e.g. a hatch or an imported block): its faces if it has any,
                // else its wires, else its loose edges - never two levels of the same thing.
                for (const type of [ShapeTypes.face, ShapeTypes.wire, ShapeTypes.edge]) {
                    const parts = shape.findSubShapes(type);
                    if (parts.length === 0) continue;
                    parts.forEach(visit);
                    return;
                }
            }
        }
    };
    shapes.forEach(visit);
    return { areaMm2: area * mmPerUnit * mmPerUnit, lengthMm: length * mmPerUnit, count: shapes.length };
}

/**
 * Opens the app's drawing in a new, empty drawing and says whether it worked. Never
 * into the drawing DraftWorks reopened from its last session: that would mix two
 * drawings, and a failed load would leave the old one on screen looking like the new.
 */
export async function openForHost(
    app: IApplication,
    url: string,
    channel: HostChannel,
    /** Sent just before `opened`: the words, in `mode=bbs`. */
    first?: () => object,
): Promise<void> {
    const send = (message: object) => channel.postMessage(JSON.stringify(message));
    try {
        await openForMeasuring(app, await fetchDrawing(url));
        if (first) send(first());
        send({ type: "opened" });
    } catch (error) {
        send({ type: "failed", reason: error instanceof Error ? error.message : String(error) });
    }
}

/** Downloads a drawing link as a file named after it. */
export async function fetchDrawing(url: string): Promise<File> {
    const name = fileNameFromUrl(url);
    if (!name) throw new Error("no file name in the link");
    const response = await fetch(url);
    if (!response.ok) throw new Error(`download failed: ${response.status}`);
    return new File([await response.blob()], name);
}

/**
 * Opens a drawing file in a new, empty drawing, ready to be measured. Throws if
 * nothing could be read from it.
 */
export async function openForMeasuring(app: IApplication, file: File): Promise<void> {
    const document = await app.newDocument(file.name);
    const before = document.modelManager.rootNode.size();
    await Transaction.executeAsync(document, "import model", () => app.dataExchange.import(document, [file]));
    // The importer reports a bad file with a toast and adds nothing.
    if (document.modelManager.rootNode.size() === before)
        throw new Error("nothing could be read from the file");
    // Every size measured is in mm, so the drawing unit has to be the file's own. The
    // editor's default is inches, and a phone or WebView starts with nothing saved: a
    // unitless site drawing is taken as mm, which is what site drawings are in.
    UnitSetup.configure({ baseUnit: app.dataExchange.lastImportUnit ?? "mm" });

    app.activeView?.cameraController.fitContent("main");
}

/**
 * A beam picked by tapping its line: its length and its two ends, in drawing units for
 * the ends and mm for the length. Undefined for anything closed, which has an area,
 * not a length.
 */
export function beamOf(shape: IShape, mmPerUnit: number): { lengthMm: number; ends: [XYZ, XYZ] } | undefined {
    const { lengthMm, areaMm2 } = measureShapes([shape], mmPerUnit);
    if (lengthMm <= 0 || areaMm2 > 0) return undefined;
    const edges = (
        shape.shapeType === ShapeTypes.edge
            ? [shape]
            : shape.shapeType === ShapeTypes.wire
              ? (shape as IWire).edgeLoop()
              : shape.findSubShapes(ShapeTypes.edge)
    ) as IEdge[];
    if (edges.length === 0) return undefined;
    return { lengthMm, ends: [edges[0].curve.startPoint(), edges.at(-1)!.curve.endPoint()] };
}
