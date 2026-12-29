import { XYZ } from "@draftworks/core";
import { expect, test } from "@rstest/core";
import { type PlacedText, wordsMessage, wordsOf } from "./words";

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
