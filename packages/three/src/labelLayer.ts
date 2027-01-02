import type { DrawingView } from "@draftworks/core";

/** Words smaller than this on screen, in CSS pixels, cannot be read, so they are not drawn. */
export const MIN_LABEL_PX = 3;

/** How long the view must stand still before the words are laid out again. */
export const LABELS_SETTLE_MS = 120;

/** How far past each edge words are kept ready, as a part of the screen, for the next drag. */
const READY = 0.5;

/** A screen in CSS pixels. */
export interface ScreenSize {
    width: number;
    height: number;
}

export function sameView(a: DrawingView | undefined, b: DrawingView): boolean {
    return a !== undefined && a.x === b.x && a.y === b.y && a.height === b.height;
}

/**
 * Where a layer of words laid out for one view has to go to sit right in another: screen
 * point `p` belongs at `p * scale + (x, y)`. Moving the whole layer once is far cheaper
 * than moving the thousands of words in it, which is what makes a drag smooth on a phone.
 */
export function layerShift(laidOut: DrawingView, shown: DrawingView, { width, height }: ScreenSize) {
    const scale = laidOut.height / shown.height;
    const pixelsPerUnit = height / shown.height;
    return {
        scale,
        x: (width / 2) * (1 - scale) + (laidOut.x - shown.x) * pixelsPerUnit,
        // Screen Y runs downwards.
        y: (height / 2) * (1 - scale) - (laidOut.y - shown.y) * pixelsPerUnit,
    };
}

/**
 * Whether a word is worth drawing: big enough to read, and on screen or near it. It is
 * `px` high, is anchored at `x`, `y`, and is at most `reach` long, whichever way it runs.
 */
export function labelShows(
    px: number,
    x: number,
    y: number,
    reach: number,
    { width, height }: ScreenSize,
): boolean {
    if (px < MIN_LABEL_PX) return false;
    const marginX = width * READY + reach;
    const marginY = height * READY + reach;
    return x >= -marginX && x <= width + marginX && y >= -marginY && y <= height + marginY;
}
