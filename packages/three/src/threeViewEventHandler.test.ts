import type { IView } from "@draftworks/core";
import { expect, test } from "@rstest/core";
import { ThreeViewHandler } from "./threeViewEventHandler";

function fakeView() {
    const calls = { pan: [] as [number, number][], fit: 0 };
    const view = {
        cameraController: {
            pan: (dx: number, dy: number) => calls.pan.push([dx, dy]),
            zoom() {},
            fitContent: () => calls.fit++,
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
