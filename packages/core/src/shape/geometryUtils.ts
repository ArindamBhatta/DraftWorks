import { Precision, Result } from "../foundation";
import { XYZ } from "../math";
import { CurveUtils, type ICurve } from "./curve";
import type { IEdge, IFace, IWire } from "./shape";
import { ShapeTypes } from "./shapeType";

export class GeometryUtils {
    static nearestPoint(wire: IWire, point: XYZ): { edge: IEdge; point: XYZ; parameter: number } {
        let minDistance = Number.MAX_VALUE;
        let nearest: { edge: IEdge; point: XYZ; parameter: number } | undefined;

        for (const edge of wire.findSubShapes(ShapeTypes.edge) as IEdge[]) {
            const tempPoint = edge.curve.nearestFromPoint(point);
            if (tempPoint.distance < minDistance) {
                nearest = { edge, point: tempPoint.point, parameter: tempPoint.parameter };
                minDistance = tempPoint.distance;
            }
        }
        return nearest!;
    }

    static curveNormal(curve: ICurve) {
        if (CurveUtils.isTrimmed(curve)) {
            curve = curve.basisCurve;
        }

        if (CurveUtils.isConic(curve)) {
            return curve.axis;
        }
        const vec = curve.dn(0, 1);
        if (vec.isParallelTo(XYZ.unitX)) return XYZ.unitZ;
        return vec.cross(XYZ.unitX).normalize()!;
    }

    private static wireNormal(wire: IWire): XYZ {
        const edges = wire.findSubShapes(ShapeTypes.edge) as IEdge[];
        if (edges.length === 0) {
            console.warn("Empty wire");
            return XYZ.unitZ;
        } else if (edges.length === 1) {
            return GeometryUtils.curveNormal(edges[0].curve);
        } else {
            const normal = GeometryUtils.edgesNormal(edges);
            if (wire.orientation() === "reversed") {
                return normal.reverse();
            }
            return normal;
        }
    }

    /**
     * The normal of the plane several edges lie in, from the first edge and the next one that
     * is not in line with it. The next one often is in line: a boundary can have a corner
     * partway along a straight side, and the two halves of a circle have the same chord.
     */
    private static edgesNormal(edges: IEdge[]): XYZ {
        const chord = ({ curve }: IEdge) =>
            curve.value(curve.lastParameter()).sub(curve.value(curve.firstParameter()));
        const first = chord(edges[0]);
        for (const edge of edges.slice(1)) {
            const normal = first.cross(chord(edge)).normalize();
            if (normal) return normal;
        }
        for (const { curve } of edges) {
            const basis = CurveUtils.isTrimmed(curve) ? curve.basisCurve : curve;
            if (CurveUtils.isConic(basis)) return basis.axis;
        }
        return XYZ.unitZ;
    }

    static isCCW(normal: XYZ, wire: IWire): boolean {
        const testNormal = GeometryUtils.wireNormal(wire);
        return testNormal.dot(normal) > 0.001;
    }

    static findNextEdge(wire: IWire, edge: IEdge): Result<IEdge> {
        const curve = edge.curve;
        const wireEndParam =
            edge.orientation() === "reversed" ? curve.firstParameter() : curve.lastParameter();
        const point = curve.value(wireEndParam);

        for (const e of wire.findSubShapes(ShapeTypes.edge)) {
            if (e.isEqual(edge)) continue;
            const testCurve = (e as IEdge).curve;
            if (
                point.distanceTo(testCurve.value(testCurve.firstParameter())) < Precision.Distance ||
                point.distanceTo(testCurve.value(testCurve.lastParameter())) < Precision.Distance
            ) {
                return Result.ok(e as IEdge);
            }
        }
        return Result.err("Cannot find next edge");
    }

    static normal(shape: IFace | IWire | IEdge): XYZ {
        if (shape.shapeType === ShapeTypes.face) {
            return (shape as IFace).normal(0.5, 0.5)[1].normalize()!;
        }

        if (shape.shapeType === ShapeTypes.edge) {
            const curve = (shape as IEdge).curve;
            return GeometryUtils.curveNormal(curve);
        }

        return GeometryUtils.wireNormal(shape as IWire);
    }

    static intersects(edge: IEdge, otherEdges: IEdge[]): { point: XYZ; parameter: number }[] {
        const result: { point: XYZ; parameter: number }[] = [];
        otherEdges.forEach((e) => {
            const intersect = edge.intersect(e);
            if (intersect.length > 0) {
                result.push(...intersect);
            }
        });
        return result;
    }
}
