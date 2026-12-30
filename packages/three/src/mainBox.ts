import { Box3 } from "three";

/** Empty space this many times wider than all that is drawn is not part of a layout. */
const FAR = 3;

/**
 * The box around the main part of a drawing. A file often holds a title sheet, or
 * something forgotten, thousands of times further away than the plans are wide: framing
 * all of it shows two specks. Such parts are split off, and the part with the most
 * objects stays. Sheets that merely stand apart are kept together.
 */
export function mainBox(boxes: readonly Box3[]): Box3 {
    let part = boxes.filter((b) => !b.isEmpty());
    for (;;) {
        const halves = splitAt(part, "x") ?? splitAt(part, "y");
        if (!halves) break;
        part = halves[0].length >= halves[1].length ? halves[0] : halves[1];
    }
    return part.reduce((all, b) => all.union(b), new Box3());
}

/** The two sides of the widest gap along the axis, if it is far wider than all that is drawn. */
function splitAt(boxes: readonly Box3[], axis: "x" | "y"): [Box3[], Box3[]] | undefined {
    if (boxes.length < 2) return undefined;
    const sorted = [...boxes].sort((a, b) => a.min[axis] - b.min[axis]);
    let end = sorted[0].max[axis];
    let gap = 0;
    let empty = 0;
    let at = 0;
    for (let i = 1; i < sorted.length; i++) {
        const space = sorted[i].min[axis] - end;
        if (space > 0) empty += space;
        if (space > gap) {
            gap = space;
            at = i;
        }
        end = Math.max(end, sorted[i].max[axis]);
    }
    const drawn = end - sorted[0].min[axis] - empty;
    return gap > 0 && gap > FAR * drawn ? [sorted.slice(0, at), sorted.slice(at)] : undefined;
}
