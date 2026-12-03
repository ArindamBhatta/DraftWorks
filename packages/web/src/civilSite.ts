import { fileNameFromUrl } from "@draftworks/app";
import {
    I18n,
    type IApplication,
    type IEdge,
    type IFace,
    type IShape,
    type IWire,
    PubSub,
    ShapeNode,
    ShapeTypes,
    Transaction,
    UnitSetup,
} from "@draftworks/core";

/**
 * CivilSite (the site engineers' Android app) opens DraftWorks in a WebView with
 * `?host=civilsite&url=<drawing>`. The app adds a JavaScript channel named `CivilSite`;
 * DraftWorks answers through it. Messages (JSON strings):
 *
 * - `{ "type": "opened" }` - the drawing is on screen.
 * - `{ "type": "failed", "reason": string }` - it could not be opened; the app shows an error.
 * - `{ "type": "pick", "areaMm2": number, "lengthMm": number, "count": number }` - what the
 *   engineer picked: the summed area of the closed shapes, the summed length of the open
 *   ones, and how many shapes were measured.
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
export async function openForHost(app: IApplication, url: string, channel: HostChannel): Promise<void> {
    const send = (message: object) => channel.postMessage(JSON.stringify(message));
    try {
        const name = fileNameFromUrl(url);
        if (!name) throw new Error("no file name in the link");
        const response = await fetch(url);
        if (!response.ok) throw new Error(`download failed: ${response.status}`);
        const file = new File([await response.blob()], name);

        const document = await app.newDocument(name);
        const before = document.modelManager.rootNode.size();
        await Transaction.executeAsync(document, "import model", () =>
            app.dataExchange.import(document, [file]),
        );
        // The importer reports a bad file with a toast and adds nothing.
        if (document.modelManager.rootNode.size() === before)
            throw new Error("nothing could be read from the file");

        app.activeView?.cameraController.fitContent();
        send({ type: "opened" });
    } catch (error) {
        send({ type: "failed", reason: error instanceof Error ? error.message : String(error) });
    }
}

/** One button over the drawing: measures the selection and sends it to CivilSite. */
export function mountCivilSiteButton(app: IApplication, channel: HostChannel) {
    const button = document.createElement("button");
    button.textContent = I18n.translate("civilsite.send");
    Object.assign(button.style, {
        position: "fixed",
        right: "16px",
        bottom: "48px",
        zIndex: "1000",
        padding: "14px 20px",
        border: "none",
        borderRadius: "4px",
        background: "#1565c0",
        color: "#fff",
        font: "600 16px system-ui, sans-serif",
        boxShadow: "0 2px 8px rgba(0,0,0,.3)",
    });
    button.onclick = () => {
        const nodes = app.activeView?.document.selection.getSelectedNodes() ?? [];
        const shapes = nodes
            .filter((n): n is ShapeNode => n instanceof ShapeNode && n.shape.isOk)
            .map((n) => n.shape.value);
        const measure = measureShapes(shapes, UnitSetup.millimetresPerUnit());
        if (measure.count === 0 || (measure.areaMm2 === 0 && measure.lengthMm === 0)) {
            PubSub.default.pub("showToast", "toast.civilsite.nothingPicked");
            return;
        }
        channel.postMessage(JSON.stringify({ type: "pick", ...measure }));
    };
    document.body.appendChild(button);
}
