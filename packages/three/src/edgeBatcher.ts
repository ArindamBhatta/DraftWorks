import {
    DynamicDrawUsage,
    Group,
    InstancedInterleavedBuffer,
    InterleavedBufferAttribute,
    Layers,
    Matrix4,
    type Object3D,
} from "three";
import type { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { Constants } from "./constants";

/**
 * An object whose lines can be drawn by an EdgeBatcher instead of by itself.
 * ThreeGeometry is the only real one; the interface exists so tests can stand in for it.
 */
export interface BatchableEdges extends Object3D {
    edges(): LineSegments2 | undefined;
    /** The material the lines are drawn with when nothing temporary is showing. */
    readonly baseEdgeMaterial: LineMaterial;
    /** TRIM is drawing something else in place of these lines - see ThreeHighlighter.highlightChange. */
    readonly linesStoodIn: boolean;
    /** Told on every sync whether the batch is drawing the lines, so it can stop drawing its own. */
    setBatched(batched: boolean): void;
}

const DRAWN_BY_BATCH = "drawnByBatch";

/** Marks a line object whose drawing has been taken over by a batch - see isDrawn. */
export function setDrawnByBatch(object: Object3D, drawn: boolean) {
    if (drawn) object.userData[DRAWN_BY_BATCH] = true;
    else delete object.userData[DRAWN_BY_BATCH];
}

/**
 * Whether a line object is on screen. A batched object's own lines are invisible because
 * the batch draws them, so `visible` alone would make window selection skip everything a
 * batch has taken over.
 */
export function isDrawn(object: Object3D): boolean {
    return object.visible || object.userData[DRAWN_BY_BATCH] === true;
}

/**
 * Where a segment goes when its slot has nothing to show: far outside any view, so the
 * clipper drops it. A real (non-zero) length rather than a point, because LineMaterial
 * normalises the segment's direction and a zero-length one would be undefined.
 */
const FAR = 1e30;
const HIDDEN_SEGMENT = [FAR, FAR, 0, FAR * 2, FAR, 0];

/** Past this many separate ranges in one frame, uploading the whole buffer is cheaper. */
const MAX_UPDATE_RANGES = 256;

const wireframeLayers = new Layers();
wireframeLayers.set(Constants.Layers.Wireframe);

function segmentCount(geometry: LineSegmentsGeometry): number {
    return (geometry.attributes["instanceStart"] as InterleavedBufferAttribute | undefined)?.count ?? 0;
}

function isIdentity(matrix: Matrix4): boolean {
    const e = matrix.elements;
    return (
        e[0] === 1 &&
        e[1] === 0 &&
        e[2] === 0 &&
        e[3] === 0 &&
        e[4] === 0 &&
        e[5] === 1 &&
        e[6] === 0 &&
        e[7] === 0 &&
        e[8] === 0 &&
        e[9] === 0 &&
        e[10] === 1 &&
        e[11] === 0 &&
        e[12] === 0 &&
        e[13] === 0 &&
        e[14] === 0 &&
        e[15] === 1
    );
}

/** One object's run of segments inside a batch. */
class Slot {
    /** First segment, or -1 until the batch places it on its next flush. */
    offset = -1;
    readonly matrix = new Matrix4();

    constructor(
        readonly member: BatchableEdges,
        readonly batch: EdgeBatch,
        readonly count: number,
        public source: LineSegmentsGeometry,
        public shown: boolean,
    ) {}
}

/**
 * Every line drawn with one material, as a single LineSegments2.
 *
 * Slots are packed end to end in one buffer that has room to spare. A slot whose object
 * is not to be drawn this frame keeps its place and is filled with HIDDEN_SEGMENT, so
 * hover, selection and the like rewrite a few floats instead of the whole buffer. Space
 * freed by a removed object is left as a hole until holes make up half the buffer, and
 * the buffer is repacked then, or when new slots no longer fit.
 */
class EdgeBatch {
    readonly mesh: LineSegments2;
    readonly slots = new Set<Slot>();
    private readonly pending = new Set<Slot>();
    private readonly dirty = new Set<Slot>();

    private positions = new Float32Array(0);
    private distances = new Float32Array(0);
    private positionUploads?: Uploads;
    private distanceUploads?: Uploads;
    private capacity = 0;
    private used = 0;
    private holes = 0;

    constructor(readonly material: LineMaterial) {
        this.mesh = new LineSegments2(new LineSegmentsGeometry(), material);
        this.mesh.layers.set(Constants.Layers.Wireframe);
        this.mesh.matrixAutoUpdate = false;
        // Spans the whole drawing, so culling would almost never save anything, and the
        // hidden slots would make its bounds meaningless anyway.
        this.mesh.frustumCulled = false;
        // Picking goes through each object's own lines, never through the batch.
        this.mesh.raycast = () => {};
    }

    /** Segments the batch has room for; for tests. */
    get segmentCapacity() {
        return this.capacity;
    }

    add(slot: Slot) {
        this.slots.add(slot);
        this.pending.add(slot);
    }

    remove(slot: Slot) {
        this.slots.delete(slot);
        this.dirty.delete(slot);
        if (this.pending.delete(slot)) return;

        this.writeHidden(slot.offset, slot.count);
        this.markRange(slot.offset, slot.count, false);
        this.holes += slot.count;
    }

    markDirty(slot: Slot) {
        if (!this.pending.has(slot)) this.dirty.add(slot);
    }

    flush() {
        let incoming = 0;
        for (const slot of this.pending) incoming += slot.count;

        if (this.used + incoming > this.capacity || this.holes * 2 > this.used) {
            this.repack();
        } else {
            for (const slot of this.pending) {
                slot.offset = this.used;
                this.used += slot.count;
                this.dirty.add(slot);
            }
            for (const slot of this.dirty) {
                this.writeSlot(slot);
                this.markRange(slot.offset, slot.count, true);
            }
        }
        // The spare room past the last slot is not drawn at all, rather than drawn as
        // hidden segments the GPU would still have to process.
        this.mesh.geometry.instanceCount = this.used;
        this.pending.clear();
        this.dirty.clear();
    }

    dispose() {
        this.mesh.geometry.dispose();
    }

    private repack() {
        let live = 0;
        for (const slot of this.slots) live += slot.count;

        this.capacity = Math.ceil(live * 1.25) + 256;
        this.positions = new Float32Array(this.capacity * 6);
        this.distances = new Float32Array(this.capacity * 2);

        let offset = 0;
        for (const slot of this.slots) {
            slot.offset = offset;
            offset += slot.count;
            this.writeSlot(slot);
        }
        this.used = live;
        this.holes = 0;
        this.writeHidden(live, this.capacity - live);

        const geometry = new LineSegmentsGeometry();
        const positionBuffer = new InstancedInterleavedBuffer(this.positions, 6, 1);
        positionBuffer.setUsage(DynamicDrawUsage);
        geometry.setAttribute("instanceStart", new InterleavedBufferAttribute(positionBuffer, 3, 0));
        geometry.setAttribute("instanceEnd", new InterleavedBufferAttribute(positionBuffer, 3, 3));
        const distanceBuffer = new InstancedInterleavedBuffer(this.distances, 2, 1);
        distanceBuffer.setUsage(DynamicDrawUsage);
        geometry.setAttribute("instanceDistanceStart", new InterleavedBufferAttribute(distanceBuffer, 1, 0));
        geometry.setAttribute("instanceDistanceEnd", new InterleavedBufferAttribute(distanceBuffer, 1, 1));
        this.positionUploads = new Uploads(positionBuffer);
        this.distanceUploads = new Uploads(distanceBuffer);

        this.mesh.geometry.dispose();
        this.mesh.geometry = geometry;
    }

    private writeSlot(slot: Slot) {
        if (slot.shown) {
            this.writePositions(slot);
        } else {
            this.writeHidden(slot.offset, slot.count);
        }
        this.writeDistances(slot);
    }

    private writePositions(slot: Slot) {
        const start = slot.source.attributes["instanceStart"] as InterleavedBufferAttribute;
        const source = start.data.array as Float32Array;
        const length = slot.count * 6;
        const base = slot.offset * 6;

        if (isIdentity(slot.matrix)) {
            this.positions.set(source.subarray(0, length), base);
            return;
        }

        const e = slot.matrix.elements;
        const target = this.positions;
        for (let i = 0; i < length; i += 3) {
            const x = source[i];
            const y = source[i + 1];
            const z = source[i + 2];
            target[base + i] = e[0] * x + e[4] * y + e[8] * z + e[12];
            target[base + i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
            target[base + i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        }
    }

    /**
     * The object's own distances along its lines, copied rather than recomputed, so a
     * dashed linetype has the same phase in the batch as when the object draws itself -
     * otherwise the dashes would visibly jump each time hover takes an object out.
     */
    private writeDistances(slot: Slot) {
        const attribute = slot.source.attributes["instanceDistanceStart"] as
            | InterleavedBufferAttribute
            | undefined;
        const base = slot.offset * 2;
        const length = slot.count * 2;
        if (attribute) {
            this.distances.set((attribute.data.array as Float32Array).subarray(0, length), base);
        } else {
            this.distances.fill(0, base, base + length);
        }
    }

    private writeHidden(offset: number, count: number) {
        const positions = this.positions;
        for (let i = offset * 6, end = (offset + count) * 6; i < end; i += 6) {
            positions[i] = HIDDEN_SEGMENT[0];
            positions[i + 1] = HIDDEN_SEGMENT[1];
            positions[i + 2] = HIDDEN_SEGMENT[2];
            positions[i + 3] = HIDDEN_SEGMENT[3];
            positions[i + 4] = HIDDEN_SEGMENT[4];
            positions[i + 5] = HIDDEN_SEGMENT[5];
        }
    }

    private markRange(offset: number, count: number, withDistances: boolean) {
        this.positionUploads?.mark(offset * 6, count * 6);
        if (withDistances) this.distanceUploads?.mark(offset * 2, count * 2);
    }
}

/**
 * Sends only the changed parts of a buffer to the GPU, so hovering one line in a drawing
 * of a million segments uploads that line's few floats rather than all of them.
 */
class Uploads {
    /** A whole-buffer upload is queued; ranges would narrow it, so none are added. */
    private whole = true;

    constructor(private readonly buffer: InstancedInterleavedBuffer) {
        buffer.onUpload(() => {
            this.whole = false;
        });
    }

    mark(start: number, count: number) {
        if (count === 0) return;
        if (!this.whole) {
            if (this.buffer.updateRanges.length >= MAX_UPDATE_RANGES) {
                // Past this many separate pieces, one upload of everything is cheaper. An
                // empty range list is what tells three to upload the lot.
                this.buffer.clearUpdateRanges();
                this.whole = true;
            } else {
                this.buffer.addUpdateRange(start, count);
            }
        }
        this.buffer.needsUpdate = true;
    }
}

/**
 * Draws the plain lines of a drawing in a handful of draw calls - one per edge material,
 * which is one per layer look - instead of one per object.
 *
 * A drawing imported from DWG/DXF is tens of thousands of separate lines, arcs and
 * polylines, and drawing each as its own object costs a draw call apiece: that, not the
 * geometry, is what makes panning a large drawing crawl, worst of all on a phone.
 *
 * Each object keeps its own LineSegments2, untouched, and that is still what picking,
 * snapping, window selection, highlighting and every command see. The batcher only
 * takes over the *drawing* of an object's lines while they look exactly as they would on
 * their own - base material, visible, on the Wireframe layer, not stood in for. The
 * moment anything temporary applies (hover, selection, fade, lock, isolation, TRIM's
 * stand-in, a hidden layer), the object draws itself again and its slot in the batch is
 * blanked. Because every one of those is a change of material, layer, visibility or
 * stand-in, the batcher does not need to be told about any of them: sync() re-reads the
 * objects right before each render.
 */
export class EdgeBatcher {
    readonly group = new Group();
    private readonly members = new Set<BatchableEdges>();
    private readonly slots = new Map<BatchableEdges, Slot>();
    private readonly batches = new Map<LineMaterial, EdgeBatch>();

    /** @param root what the members hang under; an object whose chain to it is broken or hidden is not drawn. */
    constructor(private readonly root: Object3D) {
        this.group.name = "edgeBatches";
    }

    /** Draw calls the batches make; for tests and diagnostics. */
    get batchCount() {
        return this.batches.size;
    }

    batchOf(member: BatchableEdges): LineSegments2 | undefined {
        return this.slots.get(member)?.batch.mesh;
    }

    add(member: BatchableEdges) {
        this.members.add(member);
    }

    remove(member: BatchableEdges) {
        this.members.delete(member);
        this.release(member);
        member.setBatched(false);
    }

    /** Brings every batch up to date with its members. Run right before each render. */
    sync() {
        for (const member of this.members) {
            this.syncMember(member);
        }
        for (const [material, batch] of this.batches) {
            if (batch.slots.size === 0) {
                this.group.remove(batch.mesh);
                batch.dispose();
                this.batches.delete(material);
            } else {
                batch.flush();
            }
        }
    }

    dispose() {
        for (const batch of this.batches.values()) batch.dispose();
        this.batches.clear();
        this.slots.clear();
        this.members.clear();
        this.group.clear();
    }

    private syncMember(member: BatchableEdges) {
        const edges = member.edges();
        const count = edges ? segmentCount(edges.geometry) : 0;
        if (!edges || count === 0) {
            this.release(member);
            member.setBatched(false);
            return;
        }

        const material = member.baseEdgeMaterial;
        const shown = this.isShowable(member, edges, material);
        let slot = this.slots.get(member);
        // A slot is a fixed run of segments in one batch, so a new look or a new segment
        // count needs a new slot. The same count is rewritten in place - a grip drag
        // reshapes a line every frame and should not repack the batch every frame.
        if (slot && (slot.batch.material !== material || slot.count !== count)) {
            this.release(member);
            slot = undefined;
        }

        if (!slot) {
            slot = new Slot(member, this.batchFor(material), count, edges.geometry, shown);
            slot.matrix.copy(edges.matrixWorld);
            slot.batch.add(slot);
            this.slots.set(member, slot);
        } else {
            let changed = false;
            if (slot.source !== edges.geometry) {
                slot.source = edges.geometry;
                changed = true;
            }
            if (slot.shown !== shown) {
                slot.shown = shown;
                changed = true;
            }
            if (shown && !slot.matrix.equals(edges.matrixWorld)) {
                changed = true;
            }
            if (changed) {
                slot.matrix.copy(edges.matrixWorld);
                slot.batch.markDirty(slot);
            }
        }

        member.setBatched(shown);
    }

    private isShowable(member: BatchableEdges, edges: LineSegments2, material: LineMaterial) {
        return (
            !member.linesStoodIn &&
            edges.material === material &&
            edges.layers.mask === wireframeLayers.mask &&
            this.isVisible(member)
        );
    }

    /** Visible all the way up to the root - a hidden folder hides everything in it. */
    private isVisible(member: Object3D) {
        for (let object: Object3D | null = member; object !== this.root; object = object.parent) {
            if (!object?.visible) return false;
        }
        return true;
    }

    private release(member: BatchableEdges) {
        const slot = this.slots.get(member);
        if (!slot) return;
        this.slots.delete(member);
        slot.batch.remove(slot);
    }

    private batchFor(material: LineMaterial) {
        let batch = this.batches.get(material);
        if (!batch) {
            batch = new EdgeBatch(material);
            this.batches.set(material, batch);
            this.group.add(batch.mesh);
        }
        return batch;
    }
}
