import type { DrawingView } from "@draftworks/core";
import { expect, test } from "@rstest/core";
import { labelShows, layerShift } from "./labelLayer";

const screen = { width: 400, height: 800 };

/** Where a drawing point is on screen. */
const toScreen = (view: DrawingView, x: number, y: number) => {
    const ppu = screen.height / view.height;
    return [screen.width / 2 + (x - view.x) * ppu, screen.height / 2 - (y - view.y) * ppu];
};

test("the moved layer puts every word where a fresh layout would", () => {
    const from = { x: 1000, y: 2000, height: 8000 };
    for (const to of [from, { x: 1300, y: 1700, height: 8000 }, { x: 900, y: 2500, height: 2000 }]) {
        const { scale, x, y } = layerShift(from, to, screen);
        for (const [px, py] of [
            [1000, 2000],
            [-500, 4200],
        ]) {
            const [x0, y0] = toScreen(from, px, py);
            const [x1, y1] = toScreen(to, px, py);
            expect(x0 * scale + x).toBeCloseTo(x1);
            expect(y0 * scale + y).toBeCloseTo(y1);
        }
    }
});

test("only words that can be read, on screen or near it, are drawn", () => {
    expect(labelShows(12, 200, 400, 50, screen)).toBe(true);
    expect(labelShows(2, 200, 400, 50, screen)).toBe(false);
    // Ready for a drag of half a screen, and no further.
    expect(labelShows(12, -190, 400, 50, screen)).toBe(true);
    expect(labelShows(12, -300, 400, 50, screen)).toBe(false);
    // A long title that starts far to the left still runs across the screen.
    expect(labelShows(12, -1000, 400, 1500, screen)).toBe(true);
});
