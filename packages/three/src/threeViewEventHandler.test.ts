import type { IView } from "@draftworks/core";
import { describe, expect, test } from "@rstest/core";
import { ThreeViewHandler } from "./threeViewEventHandler";

function fakeView() {
    const calls = { pan: [] as [number, number][], fit: 0, centre: 0, magnify: [] as number[][] };
    const view = {
        cameraController: {
            pan: (dx: number, dy: number) => calls.pan.push([dx, dy]),
            zoom() {},
            fitContent: () => calls.fit++,
            centre: () => calls.centre++,
            magnify: (...args: number[]) => calls.magnify.push(args),
        },
        update() {},
    } as unknown as IView;
    return { view, calls };
}

const touch = (pointerId: number, x: number, y: number) =>
    ({
        pointerType: "touch",
        pointerId,
        offsetX: x,
        offsetY: y,
        isPrimary: pointerId === 1,
        buttons: 1,
    }) as PointerEvent;

test("in pan mode one finger drags the view", () => {
    const handler = new ThreeViewHandler();
    handler.panMode = true;
    const { view, calls } = fakeView();
    handler.pointerDown(view, touch(1, 100, 100));
    handler.pointerMove(view, touch(1, 120, 90));
    handler.pointerMove(view, touch(1, 130, 95));
    handler.pointerUp(view, touch(1, 130, 95));
    expect(calls.pan).toEqual([
        [20, -10],
        [10, 5],
    ]);
});

test("without pan mode one finger leaves the view alone", () => {
    const handler = new ThreeViewHandler();
    const { view, calls } = fakeView();
    handler.pointerDown(view, touch(1, 100, 100));
    handler.pointerMove(view, touch(1, 120, 90));
    handler.pointerMove(view, touch(1, 130, 95));
    expect(calls.pan).toEqual([]);
});

test("in pan mode a double tap fits the drawing", () => {
    const handler = new ThreeViewHandler();
    handler.panMode = true;
    const { view, calls } = fakeView();
    handler.pointerDown(view, touch(1, 100, 100));
    handler.pointerUp(view, touch(1, 100, 100));
    handler.pointerDown(view, touch(1, 104, 102));
    expect(calls.fit).toBe(1);
});

describe("smooth touch", () => {
    const smooth = (panMode: boolean) => {
        const handler = new ThreeViewHandler();
        handler.panMode = panMode;
        handler.smoothTouch = true;
        return { handler, ...fakeView() };
    };

    test("two fingers move and zoom at once, also while a tool runs", () => {
        for (const panMode of [true, false]) {
            const { handler, view, calls } = smooth(panMode);
            handler.pointerDown(view, touch(1, 100, 100));
            handler.pointerDown(view, touch(2, 200, 100));
            handler.pointerMove(view, touch(2, 300, 100));
            expect(calls.pan).toEqual([[50, 0]]);
            // Twice as far apart is twice as big, about the point between the fingers.
            expect(calls.magnify).toEqual([[200, 100, 2]]);
            handler.pointerMove(view, touch(1, 100, 300));
            expect(calls.pan[1]).toEqual([0, 100]);
            expect(calls.magnify[1][2]).toBeCloseTo(Math.SQRT2);
        }
    });

    test("a second finger takes over where the first one has dragged to", () => {
        const { handler, view, calls } = smooth(true);
        handler.pointerDown(view, touch(1, 100, 100));
        handler.pointerMove(view, touch(1, 150, 100));
        handler.pointerDown(view, touch(2, 250, 100));
        handler.pointerMove(view, touch(1, 152, 100));
        expect(calls.pan).toEqual([
            [50, 0],
            [1, 0],
        ]);
        expect(calls.magnify[0][2]).toBeCloseTo(0.98);
    });

    test("the finger left after a pinch goes on dragging, and lifting it is no tap", () => {
        const { handler, view, calls } = smooth(true);
        handler.pointerDown(view, touch(1, 100, 100));
        handler.pointerDown(view, touch(2, 200, 100));
        handler.pointerMove(view, touch(2, 210, 100));
        handler.pointerUp(view, touch(2, 210, 100));
        handler.pointerMove(view, touch(1, 103, 104));
        expect(calls.pan.at(-1)).toEqual([3, 4]);
        handler.pointerUp(view, touch(1, 103, 104));
        handler.pointerDown(view, touch(1, 103, 104));
        expect(calls.centre).toBe(0);
    });

    test("a double tap centres the drawing", () => {
        const { handler, view, calls } = smooth(true);
        handler.pointerDown(view, touch(1, 100, 100));
        handler.pointerUp(view, touch(1, 100, 100));
        handler.pointerDown(view, touch(1, 104, 102));
        expect([calls.centre, calls.fit]).toEqual([1, 0]);
    });
});
