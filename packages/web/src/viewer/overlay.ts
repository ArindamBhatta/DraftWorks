import { type EdgeMeshData, type IDocument, type LineType, MeshDataUtils, type XYZ } from "@draftworks/core";

/** Colours of what the viewer draws over the plan. */
export const OverlayColors = {
    area: 0x1e88e5,
    opening: 0xe53935,
    beam: 0x43a047,
    measure: 0xff9800,
} as const;

/** One mesh of line segments through the points, back to the first one if closed. */
export function outlineMesh(
    points: readonly XYZ[],
    closed: boolean,
    color: number,
    lineType: LineType = "solid",
    lineWidth = 3,
): EdgeMeshData {
    const position: number[] = [];
    const segments = closed ? points.length : points.length - 1;
    for (let i = 0; i < segments; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        position.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
    return { position: new Float32Array(position), range: [], color, lineType, lineWidth };
}

/**
 * A shape drawn on top of the plan and never saved into it: temporary meshes only,
 * not nodes, so it cannot reach the document, undo or a save.
 */
export class Overlay {
    private _ids: number[] = [];

    constructor(readonly document: IDocument) {}

    show(points: readonly XYZ[], closed: boolean, color: number) {
        this.clear(false);
        const context = this.document.visual.context;
        if (points.length >= 2) {
            this._ids.push(context.displayMesh([outlineMesh(points, closed, color)], { onTop: true }));
        }
        if (points.length > 0) {
            const corners = points.map((p) => MeshDataUtils.createVertexMesh(p, 9, color));
            this._ids.push(context.displayMesh(corners, { onTop: true }));
        }
        this.document.visual.update();
    }

    clear(update = true) {
        for (const id of this._ids) this.document.visual.context.removeMesh(id);
        this._ids = [];
        if (update) this.document.visual.update();
    }
}
