// The batcher draws many objects' lines as one, but each object keeps its own lines for
// picking and for every temporary look. These cover the hand-over between the two: an
// object is drawn exactly once - by the batch while it looks plain, by itself the moment
// it does not - and the batch's copy follows the object's position and life.

import { expect, test } from "@rstest/core";
import { Group, type InterleavedBufferAttribute, Object3D } from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { Constants } from "./constants";
import { type BatchableEdges, EdgeBatcher, isDrawn } from "./edgeBatcher";

class FakeGeometry extends Object3D implements BatchableEdges {
    readonly lines: LineSegments2;
    linesStoodIn = false;
    batched = false;

    constructor(
        readonly baseEdgeMaterial: LineMaterial,
        positions: number[],
    ) {
        super();
        const geometry = new LineSegmentsGeometry();
        geometry.setPositions(positions);
        this.lines = new LineSegments2(geometry, baseEdgeMaterial);
        this.lines.layers.set(Constants.Layers.Wireframe);
        this.lines.computeLineDistances();
        this.add(this.lines);
    }

    edges() {
        return this.lines;
    }

    setBatched(batched: boolean) {
        this.batched = batched;
        this.lines.visible = !batched;
        this.lines.userData["drawnByBatch"] = batched || undefined;
    }
}

function setup() {
    const root = new Group();
    const batcher = new EdgeBatcher(root);
    const sync = () => {
        // What the renderer does right before scene.onBeforeRender runs the batcher.
        root.updateMatrixWorld(true);
        batcher.sync();
    };
    return { root, batcher, sync };
}

function batchPositions(batcher: EdgeBatcher, member: BatchableEdges): number[] {
    const mesh = batcher.batchOf(member)!;
    const attribute = mesh.geometry.attributes["instanceStart"] as InterleavedBufferAttribute;
    return Array.from(attribute.data.array as Float32Array);
}

/** The segments of a batch that are actually drawn, as [x0,y0,z0,x1,y1,z1] rows. */
function drawnSegments(batcher: EdgeBatcher, member: BatchableEdges): number[][] {
    const flat = batchPositions(batcher, member);
    const rows: number[][] = [];
    for (let i = 0; i < flat.length; i += 6) {
        if (Math.abs(flat[i]) < 1e20) rows.push(flat.slice(i, i + 6));
    }
    return rows;
}

const red = new LineMaterial({ color: 0xff0000 });
const blue = new LineMaterial({ color: 0x0000ff });
const highlight = new LineMaterial({ color: 0xffff00 });

test("objects with the same look share one batch and stop drawing themselves", () => {
    const { root, batcher, sync } = setup();
    const a = new FakeGeometry(red, [0, 0, 0, 1, 0, 0]);
    const b = new FakeGeometry(red, [0, 1, 0, 1, 1, 0, 1, 1, 0, 2, 2, 0]);
    root.add(a, b);
    batcher.add(a);
    batcher.add(b);
    sync();

    expect(batcher.batchCount).toBe(1);
    expect(batcher.batchOf(a)).toBe(batcher.batchOf(b));
    expect(drawnSegments(batcher, a)).toEqual([
        [0, 0, 0, 1, 0, 0],
        [0, 1, 0, 1, 1, 0],
        [1, 1, 0, 2, 2, 0],
    ]);
    expect(a.lines.visible).toBe(false);
    // Still on screen as far as window selection is concerned.
    expect(isDrawn(a.lines)).toBe(true);
});

test("objects with different looks go to different batches", () => {
    const { root, batcher, sync } = setup();
    const a = new FakeGeometry(red, [0, 0, 0, 1, 0, 0]);
    const b = new FakeGeometry(blue, [0, 1, 0, 1, 1, 0]);
    root.add(a, b);
    batcher.add(a);
    batcher.add(b);
    sync();

    expect(batcher.batchCount).toBe(2);
    expect(batcher.batchOf(a)!.material).toBe(red);
    expect(batcher.batchOf(b)!.material).toBe(blue);
});

test("a highlighted object leaves the batch and draws itself, then comes back", () => {
    const { root, batcher, sync } = setup();
    const a = new FakeGeometry(red, [0, 0, 0, 1, 0, 0]);
    const b = new FakeGeometry(red, [5, 5, 0, 6, 6, 0]);
    root.add(a, b);
    batcher.add(a);
    batcher.add(b);
    sync();

    a.lines.material = highlight;
    sync();
    expect(a.lines.visible).toBe(true);
    expect(drawnSegments(batcher, b)).toEqual([[5, 5, 0, 6, 6, 0]]);

    a.lines.material = red;
    sync();
    expect(a.lines.visible).toBe(false);
    expect(drawnSegments(batcher, a)).toEqual([
        [0, 0, 0, 1, 0, 0],
        [5, 5, 0, 6, 6, 0],
    ]);
});

test("hover uploads only the hovered object's segments, not the whole batch", () => {
    const { root, batcher, sync } = setup();
    const members = Array.from({ length: 100 }, (_, i) => new FakeGeometry(red, [i, 0, 0, i, 1, 0]));
    for (const member of members) {
        root.add(member);
        batcher.add(member);
    }
    sync();
    const buffer = (
        batcher.batchOf(members[0])!.geometry.attributes["instanceStart"] as InterleavedBufferAttribute
    ).data;
    // Stands in for the renderer having uploaded the freshly built buffer.
    buffer.onUploadCallback();

    members[40].lines.material = highlight;
    sync();
    expect(buffer.updateRanges).toEqual([{ start: 40 * 6, count: 6 }]);
});

test("a stood-in, isolated or hidden object is not drawn by the batch", () => {
    const { root, batcher, sync } = setup();
    const folder = new Group();
    root.add(folder);
    const stoodIn = new FakeGeometry(red, [0, 0, 0, 1, 0, 0]);
    const isolated = new FakeGeometry(red, [0, 1, 0, 1, 1, 0]);
    const inHiddenFolder = new FakeGeometry(red, [0, 2, 0, 1, 2, 0]);
    const plain = new FakeGeometry(red, [0, 3, 0, 1, 3, 0]);
    root.add(stoodIn, isolated, plain);
    folder.add(inHiddenFolder);
    for (const member of [stoodIn, isolated, inHiddenFolder, plain]) batcher.add(member);

    stoodIn.linesStoodIn = true;
    isolated.lines.layers.set(Constants.Layers.Isolation);
    folder.visible = false;
    sync();

    expect(drawnSegments(batcher, plain)).toEqual([[0, 3, 0, 1, 3, 0]]);
    expect([stoodIn.batched, isolated.batched, inHiddenFolder.batched, plain.batched]).toEqual([
        false,
        false,
        false,
        true,
    ]);
});

test("moving an object moves its lines in the batch", () => {
    const { root, batcher, sync } = setup();
    const folder = new Group();
    root.add(folder);
    const a = new FakeGeometry(red, [0, 0, 0, 1, 0, 0]);
    folder.add(a);
    batcher.add(a);
    sync();

    a.position.set(10, 0, 0);
    sync();
    expect(drawnSegments(batcher, a)).toEqual([[10, 0, 0, 11, 0, 0]]);

    // A parent's move counts too, though the object itself was never touched.
    folder.position.set(0, 5, 0);
    sync();
    expect(drawnSegments(batcher, a)).toEqual([[10, 5, 0, 11, 5, 0]]);
});

test("a reshaped object is redrawn, with the same or a different segment count", () => {
    const { root, batcher, sync } = setup();
    const a = new FakeGeometry(red, [0, 0, 0, 1, 0, 0]);
    root.add(a);
    batcher.add(a);
    sync();

    const same = new LineSegmentsGeometry();
    same.setPositions([0, 0, 0, 2, 0, 0]);
    a.lines.geometry = same;
    sync();
    expect(drawnSegments(batcher, a)).toEqual([[0, 0, 0, 2, 0, 0]]);

    const more = new LineSegmentsGeometry();
    more.setPositions([0, 0, 0, 3, 0, 0, 3, 0, 0, 3, 3, 0]);
    a.lines.geometry = more;
    sync();
    expect(drawnSegments(batcher, a)).toEqual([
        [0, 0, 0, 3, 0, 0],
        [3, 0, 0, 3, 3, 0],
    ]);
});

test("removing objects clears their lines, and an emptied batch goes away", () => {
    const { root, batcher, sync } = setup();
    const a = new FakeGeometry(red, [0, 0, 0, 1, 0, 0]);
    const b = new FakeGeometry(red, [5, 5, 0, 6, 6, 0]);
    root.add(a, b);
    batcher.add(a);
    batcher.add(b);
    sync();

    batcher.remove(a);
    sync();
    expect(drawnSegments(batcher, b)).toEqual([[5, 5, 0, 6, 6, 0]]);

    batcher.remove(b);
    sync();
    expect(batcher.batchCount).toBe(0);
    expect(batcher.group.children.length).toBe(0);
});

test("objects added after the batch is full are all drawn", () => {
    const { root, batcher, sync } = setup();
    const first = new FakeGeometry(red, [0, 0, 0, 1, 0, 0]);
    root.add(first);
    batcher.add(first);
    sync();

    // Far more than the spare room the first build left.
    const added = Array.from({ length: 2000 }, (_, i) => new FakeGeometry(red, [i, 1, 0, i, 2, 0]));
    for (const member of added) {
        root.add(member);
        batcher.add(member);
    }
    sync();
    expect(drawnSegments(batcher, first).length).toBe(2001);
});
