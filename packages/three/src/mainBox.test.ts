import { expect, test } from "@rstest/core";
import { Box3, Vector3 } from "three";
import { mainBox } from "./mainBox";

const box = (x: number, y: number, size: number) =>
    new Box3(new Vector3(x, y, 0), new Vector3(x + size, y + size, 0));

test("a title sheet kilometres away does not shrink the plans to a speck", () => {
    const plans = [
        box(4_025_000, -2_300_000, 70_000),
        box(4_100_000, -2_300_000, 70_000),
        box(4_100_000, -2_220_000, 9),
    ];
    const main = mainBox([box(330, 929, 1300), ...plans, box(700, 1000, 50)]);
    expect(main.min.x).toBe(4_025_000);
    expect(main.max.x).toBe(4_170_000);
    expect(main.max.y).toBe(-2_219_991);
});

test("sheets that merely stand apart stay together, and an empty drawing stays empty", () => {
    const main = mainBox([box(0, 0, 100), box(300, 0, 100), box(0, 500, 100)]);
    expect([main.min.x, main.max.x, main.max.y]).toEqual([0, 400, 600]);
    expect(mainBox([new Box3()]).isEmpty()).toBe(true);
});

test("several far parts are all left out, not only the furthest", () => {
    const main = mainBox([
        box(-4_000_000, 0, 50),
        box(0, 0, 1000),
        box(4_000_000, 0, 60_000),
        box(4_100_000, 0, 60_000),
    ]);
    expect([main.min.x, main.max.x]).toEqual([4_000_000, 4_160_000]);
});
