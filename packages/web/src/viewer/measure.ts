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

/** The distance around a polygon, the closing edge included. */
export function polygonPerimeter(points: readonly Point2[]): number {
    let sum = 0;
    for (let i = 0; i < points.length; i++) sum += distance(points[i], points[(i + 1) % points.length]);
    return sum;
}

/** Along an open path: the sum of its segments. */
export function pathLength(points: readonly Point2[]): number {
    let sum = 0;
    for (let i = 1; i < points.length; i++) sum += distance(points[i - 1], points[i]);
    return sum;
}

/**
 * `area` is added to the total and `opening` taken off it - AutoCAD AREA's Add and
 * Subtract. The names are what CivilSite has always read, so they stay.
 */
export type PartKind = "area" | "opening" | "beam";

/**
 * How a part was picked: corners tapped one by one, a closed object (polyline, circle,
 * region) tapped, or a hatch tapped. A hatch marks concrete already cast.
 */
export type PartSource = "corners" | "object" | "hatch";

/**
 * One thing the engineer added to the AREA total. Sizes and points are in mm.
 * An opening's area is its own size, kept positive: its kind says it is taken away.
 */
export interface Part {
    kind: PartKind;
    name: string;
    source?: PartSource;
    areaMm2?: number;
    perimeterMm?: number;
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
 * The next number for a label: one more than the highest in use, so deleting
 * "Area 1" never gives a second "Area 2".
 */
export function nextNumber(parts: readonly Part[], label: string): number {
    let highest = 0;
    for (const part of parts) {
        if (!part.name.startsWith(`${label} `)) continue;
        const n = Number(part.name.slice(label.length + 1));
        if (Number.isInteger(n) && n > highest) highest = n;
    }
    return highest + 1;
}

/** A text written on the drawing: what it says and where it starts, in mm. */
export interface DrawingText {
    content: string;
    point: Point2;
}

/** A beam's size is written beside its line, not on it: this far still counts. */
const BEAM_TEXT_REACH_MM = 1000;

/** What CivilSite reads at most. */
const MAX_TEXTS = 50;
const MAX_TEXT_LENGTH = 100;

function insidePolygon(points: readonly Point2[], [x, y]: Point2): boolean {
    let inside = false;
    for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i];
        const [bx, by] = points[(i + 1) % points.length];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    return inside;
}

function distanceToSegment(a: Point2, b: Point2, p: Point2): number {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length2 = dx * dx + dy * dy;
    const t =
        length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2));
    return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
}

/**
 * The texts that belong to the pick, such as "S1 150 THK" or "B1 230X450": those inside
 * an area (but not inside an opening) and those beside a beam. Each text once, on one
 * line; long notes are left out.
 */
export function textsInPick(texts: readonly DrawingText[], parts: readonly Part[]): string[] {
    const belongs = (point: Point2) =>
        parts.some(
            (part) =>
                part.kind === "beam" &&
                part.points.length > 1 &&
                distanceToSegment(part.points[0], part.points[part.points.length - 1], point) <=
                    BEAM_TEXT_REACH_MM,
        ) ||
        (parts.some((part) => part.kind === "area" && insidePolygon(part.points, point)) &&
            !parts.some((part) => part.kind === "opening" && insidePolygon(part.points, point)));

    const found = new Set<string>();
    for (const { content, point } of texts) {
        const line = content.replace(/\s+/g, " ").trim();
        if (line && line.length <= MAX_TEXT_LENGTH && belongs(point)) found.add(line);
    }
    return [...found].slice(0, MAX_TEXTS);
}

/**
 * The one message "Use this area" sends. `areaMm2`, `lengthMm` and `count` mean what
 * they always did, so an older CivilSite still reads it. Each part carries its
 * `source` too: a `hatch` part is concrete already cast.
 */
export function pickMessage(parts: readonly Part[], texts: readonly DrawingText[] = []) {
    return {
        type: "pick" as const,
        areaMm2: round(netAreaMm2(parts)),
        lengthMm: round(totalLengthMm(parts)),
        count: parts.length,
        texts: textsInPick(texts, parts),
        parts: parts.map((part) => ({
            ...part,
            ...(part.areaMm2 === undefined ? {} : { areaMm2: round(part.areaMm2) }),
            ...(part.perimeterMm === undefined ? {} : { perimeterMm: round(part.perimeterMm) }),
            ...(part.lengthMm === undefined ? {} : { lengthMm: round(part.lengthMm) }),
            points: part.points.map(([x, y]) => [round(x), round(y)] as [number, number]),
        })),
    };
}

/** To 0.01 mm: far finer than a drawing is read, and no 5999.999999999999 in the message. */
function round(value: number): number {
    return Math.round(value * 100) / 100;
}
