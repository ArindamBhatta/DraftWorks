import { type DxfDrawing, type DxfEntity, drawnUnit, dxfToNodes } from "@draftworks/app";
import { type IDocument, layoutText, TextAnnotation, UnitSetup, XYZ } from "@draftworks/core";
import { visibleTexts } from "./objects";

/**
 * The words on the drawing and where they are, for CivilSite's bar bending schedule
 * (`mode=bbs`). A schedule is a table drawn with loose texts, so it can only be read by
 * position; and two beams with the same mark are two texts with the same content. So
 * nothing is left out or merged here: the app decides what the words mean.
 */

/** One line of text. Lengths in mm, as drawn (not corrected for scale). */
export interface Word {
    /** The line itself, spaces tidied. */
    t: string;
    /** Where the line starts: the left end of its baseline. */
    x: number;
    y: number;
    /** Its width, estimated from the number of letters - see layoutText. */
    w: number;
    /** Letter height. */
    h: number;
    /** Degrees, anticlockwise from the X axis. */
    r: number;
}

/** Enough for a file holding many sheets; past it `more` says the rest was cut. */
export const MAX_WORDS = 12000;
const MAX_WORD_LENGTH = 200;

/** What wordsOf needs of a TextAnnotation. */
export interface PlacedText {
    readonly content: string;
    readonly position: XYZ;
    readonly height: number;
    readonly boxWidth: number;
    /** The text's own X direction, its rotation included. */
    readonly direction: XYZ;
}

const round = (value: number) => Math.round(value * 10) / 10;

export function wordsOf(texts: readonly PlacedText[], mmPerUnit: number): Word[] {
    const words: Word[] = [];
    for (const text of texts) {
        const { lines, lineHeight } = layoutText(text.content, text.height, text.boxWidth);
        const dir = text.direction;
        // Down the page from the text's own point of view.
        const down = new XYZ({ x: dir.y, y: -dir.x, z: 0 });
        // MTEXT hangs from its top edge, TEXT sits on the baseline of its last line.
        const first = text.boxWidth > 0 ? text.height : -(lines.length - 1) * lineHeight;
        lines.forEach((line, i) => {
            const t = line.replace(/\s+/g, " ").trim().slice(0, MAX_WORD_LENGTH);
            if (!t) return;
            const at = text.position.add(down.multiply(first + i * lineHeight));
            words.push({
                t,
                x: round(at.x * mmPerUnit),
                y: round(at.y * mmPerUnit),
                w: round(layoutText(t, text.height).width * mmPerUnit),
                h: round(text.height * mmPerUnit),
                r: round((Math.atan2(dir.y, dir.x) * 180) / Math.PI),
            });
        });
    }
    return words;
}

/** The `words` message. An empty list means the drawing has no text: a scan, or lines only. */
export function wordsMessage(document: IDocument | undefined) {
    return messageOf(document ? visibleTexts(document) : []);
}

/**
 * The same message for a drawing that was read but not opened (`mode=check`). Only the
 * texts become nodes, and none is added to `document`, so no shape is built or drawn: that
 * is nearly all the work of opening a drawing, and a big one can fail on it.
 */
export function wordsOfDrawing(document: IDocument, drawing: DxfDrawing) {
    const worded = (entities: DxfEntity[]) =>
        entities.filter((e) => e.type === "text" || e.type === "insert");
    const { children } = dxfToNodes(
        document,
        {
            ...drawing,
            entities: worded(drawing.entities),
            blocks: drawing.blocks.map((b) => ({ ...b, entities: worded(b.entities) })),
        },
        document.name,
        { deferChildren: true, opening: true },
    );
    // As openForMeasuring: a file that names no unit is in mm.
    UnitSetup.configure({ baseUnit: drawnUnit(drawing) ?? "mm" });
    const hidden = new Set(document.modelManager.layers.filter((l) => !l.visible).map((l) => l.id));
    return messageOf(
        children.filter(
            (n): n is TextAnnotation => n instanceof TextAnnotation && n.visible && !hidden.has(n.layerId),
        ),
    );
}

function messageOf(texts: readonly TextAnnotation[]) {
    const words = wordsOf(
        texts.map((text) => ({
            content: text.content,
            position: text.position,
            height: text.height,
            boxWidth: text.boxWidth,
            direction: text.rotatedXAxis(),
        })),
        UnitSetup.millimetresPerUnit(),
    );
    return { type: "words" as const, words: words.slice(0, MAX_WORDS), more: words.length > MAX_WORDS };
}
