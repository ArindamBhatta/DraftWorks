import { UnitSetup, type XYZ } from "@draftworks/core";
import { distance, polygonArea } from "./measure";

/** Area of traced corners, in mm². */
export function tracedAreaMm2(points: readonly XYZ[]): number {
    const mm = UnitSetup.millimetresPerUnit();
    return polygonArea(points.map((p) => [p.x, p.y])) * mm * mm;
}

/** Distance between two picked points, in mm. */
export function pickedDistanceMm(a: XYZ, b: XYZ): number {
    return distance([a.x, a.y], [b.x, b.y]) * UnitSetup.millimetresPerUnit();
}
