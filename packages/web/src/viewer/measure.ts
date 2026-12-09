/**
 * The sums behind the viewer's measuring tools and CivilSite's pick message. No DOM,
 * no kernel: plain numbers in, plain numbers out, so it is easy to test.
 */

/** A point on the drawing: x and y. Plans are flat, so z is ignored. */
export type Point2 = readonly [number, number];

/** Shoelace formula. Any corner order, clockwise or not; always positive. */
export function polygonArea(points: readonly Point2[]): number {
    let twice = 0;
    for (let i = 0; i < points.length; i++) {
        const [x1, y1] = points[i];
        const [x2, y2] = points[(i + 1) % points.length];
        twice += x1 * y2 - x2 * y1;
    }
    return Math.abs(twice) / 2;
}

export function distance(a: Point2, b: Point2): number {
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** Drawing units to mm, for a list of points. */
export function pointsToMm(points: readonly Point2[], mmPerUnit: number): [number, number][] {
    return points.map(([x, y]) => [x * mmPerUnit, y * mmPerUnit]);
}

/** "4500 mm (4.50 m)" */
export function formatDistance(mm: number): string {
    return `${Math.round(mm)} mm (${(mm / 1000).toFixed(2)} m)`;
}

/** "24.00 m²" */
export function formatArea(mm2: number): string {
    return `${(mm2 / 1e6).toFixed(2)} m²`;
}

/** "6.00 m" */
export function formatLength(mm: number): string {
    return `${(mm / 1000).toFixed(2)} m`;
}

export type PartKind = "area" | "opening" | "beam";

/**
 * One thing the engineer added in pick mode. Sizes and points are in mm.
 * An opening's area is its own size, kept positive: its kind says it is taken away.
 */
export interface Part {
    kind: PartKind;
    name: string;
    areaMm2?: number;
    lengthMm?: number;
    points: [number, number][];
}

/** Areas minus openings. */
export function netAreaMm2(parts: readonly Part[]): number {
    return parts.reduce((sum, part) => {
        if (part.kind === "area") return sum + (part.areaMm2 ?? 0);
        if (part.kind === "opening") return sum - (part.areaMm2 ?? 0);
        return sum;
    }, 0);
}

/** The sum of the beams. */
export function totalLengthMm(parts: readonly Part[]): number {
    return parts.reduce((sum, part) => sum + (part.kind === "beam" ? (part.lengthMm ?? 0) : 0), 0);
}

/**
 * The next number for a kind: one more than the highest in use, so deleting
 * "Area 1" never gives a second "Area 2".
 */
export function nextNumber(parts: readonly Part[], kind: PartKind, label: string): number {
    let highest = 0;
    for (const part of parts) {
        if (part.kind !== kind || !part.name.startsWith(`${label} `)) continue;
        const n = Number(part.name.slice(label.length + 1));
        if (Number.isInteger(n) && n > highest) highest = n;
    }
    return highest + 1;
}

/**
 * The one message "Use this area" sends. `areaMm2`, `lengthMm` and `count` mean what
 * they always did, so an older CivilSite still reads it; `parts` is new.
 */
export function pickMessage(parts: readonly Part[]) {
    return {
        type: "pick" as const,
        areaMm2: round(netAreaMm2(parts)),
        lengthMm: round(totalLengthMm(parts)),
        count: parts.length,
        parts: parts.map((part) => ({
            ...part,
            ...(part.areaMm2 === undefined ? {} : { areaMm2: round(part.areaMm2) }),
            ...(part.lengthMm === undefined ? {} : { lengthMm: round(part.lengthMm) }),
            points: part.points.map(([x, y]) => [round(x), round(y)] as [number, number]),
        })),
    };
}

/** To 0.01 mm: far finer than a drawing is read, and no 5999.999999999999 in the message. */
function round(value: number): number {
    return Math.round(value * 100) / 100;
}
