import { type DxfEntity, dxfVec, emptyDrawing } from "@draftworks/app";
import { type IDocument, type Layer, XYZ } from "@draftworks/core";
import { expect, test } from "@rstest/core";
import { type PlacedText, wordsMessage, wordsOf, wordsOfDrawing } from "./words";

const at = (x: number, y: number) => new XYZ({ x, y, z: 0 });
const text = (content: string, x: number, y: number, more: Partial<PlacedText> = {}): PlacedText => ({
    content,
    position: at(x, y),
    height: 200,
    boxWidth: 0,
    direction: XYZ.unitX,
    ...more,
});

test("every text goes along with its place; two beams with one mark are two words", () => {
    const words = wordsOf([text("TBX-1(300X600)", 100, 200), text("TBX-1(300X600)", 100, 9000)], 1);
    expect(words).toEqual([
        { t: "TBX-1(300X600)", x: 100, y: 200, w: 1540, h: 200, r: 0 },
        { t: "TBX-1(300X600)", x: 100, y: 9000, w: 1540, h: 200, r: 0 },
    ]);
});

test("places are in mm whatever unit the drawing is in", () => {
    const [word] = wordsOf([text("S2", 1.5, 2, { height: 0.2 })], 1000);
    expect(word).toMatchObject({ x: 1500, y: 2000, h: 200 });
});

test("MTEXT hangs from its top edge, and each line is its own word", () => {
    const words = wordsOf([text("TBX-2\n\n(300X450)", 0, 1000, { boxWidth: 3000 })], 1);
    expect(words.map((w) => [w.t, w.y])).toEqual([
        ["TBX-2", 800],
        ["(300X450)", 200],
    ]);
});

test("a beam label turned up the page keeps its angle, and its lines go sideways", () => {
    const words = wordsOf([text("TBY-1\n(300X600)", 5000, 0, { boxWidth: 3000, direction: at(0, 1) })], 1);
    expect(words.map((w) => [w.t, w.x, w.r])).toEqual([
        ["TBY-1", 5200, 90],
        ["(300X600)", 5500, 90],
    ]);
});

test("blank texts are left out; no drawing means no words", () => {
    expect(wordsOf([text("  ", 0, 0), text("A  B", 0, 0)], 1).map((w) => w.t)).toEqual(["A B"]);
    expect(wordsMessage(undefined)).toEqual({ type: "words", words: [], more: false });
});

test("a drawing that is only read gives its words, those in blocks too, and builds no shape", () => {
    const layers: Layer[] = [];
    const document = {
        name: "a.dwg",
        history: { disabled: true },
        modelManager: {
            layers,
            addLayer: (name: string) => {
                const layer = { id: name, name, visible: true } as Layer;
                layers.push(layer);
                return layer;
            },
        },
    } as unknown as IDocument;
    const words = (content: string, x: number, layer = "0"): DxfEntity => ({
        type: "text",
        layer,
        content,
        position: dxfVec(x, 0),
        height: 200,
        rotation: 0,
        boxWidth: 0,
        multiline: false,
        attachment: 1,
        normal: dxfVec(0, 0, 1),
    });
    const drawing = emptyDrawing();
    const layer = { color: undefined, frozen: false, locked: false, plot: true, lineType: "CONTINUOUS" };
    drawing.layers = [
        { ...layer, name: "0", off: false },
        { ...layer, name: "OLD", off: true },
    ];
    drawing.blocks = [{ name: "ROOM", basePoint: dxfVec(0, 0), entities: [words("TOILET", 10)] }];
    drawing.entities = [
        // The geometry kernel is not there in a test: building this line would fail.
        { type: "line", layer: "0", start: dxfVec(0, 0), end: dxfVec(10, 5) },
        words("GROUND FLOOR PLAN", 0),
        words("NOT SHOWN", 0, "OLD"),
        {
            type: "insert",
            layer: "0",
            blockName: "room",
            position: dxfVec(1000, 0),
            scale: dxfVec(1, 1, 1),
            rotation: 0,
            normal: dxfVec(0, 0, 1),
            columns: 1,
            rows: 1,
            columnSpacing: 0,
            rowSpacing: 0,
        },
    ];
    const message = wordsOfDrawing(document, drawing);
    expect(message.type).toBe("words");
    expect(message.words.map((w) => [w.t, w.x])).toEqual([
        ["GROUND FLOOR PLAN", 0],
        ["TOILET", 1010],
    ]);
});
