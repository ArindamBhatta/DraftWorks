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
    /** The scale check, in pick mode. The sizes above stay as drawn: see correctedPart. */
    scale?: Scale;
}

/** A written dimension against the same distance on the drawing. */
export interface ScaleCheck {
    writtenMm: number;
    measuredMm: number;
}

/**
 * Where a factor comes from when no dimension was checked: `typed` - the engineer gave the
 * drawing's scale, 1 : 50; `none` - the engineer said it has none, so sizes stay as drawn.
 */
export type ScaleSource = "typed" | "none";

/** The scale of a drawing that, the engineer says, has none. */
export const NO_SCALE: Scale = { state: "ok", factor: 1, checks: [], source: "none" };

/** The scale the engineer typed: at 1 : 50 every drawn length is 50 times longer on site. */
export function typedScale(factor: number): Scale {
    return { state: "ok", factor, checks: [], source: "typed" };
}

/** "50", "1:50" or "1 : 50" give 50; "2:1" gives 0.5. Undefined if it is no scale. */
export function parseScale(text: string): number | undefined {
    const match = /^(?:(\d+(?:\.\d+)?)\s*:\s*)?(\d+(?:\.\d+)?)$/.exec(text.trim());
    if (!match) return undefined;
    const factor = Number(match[2]) / Number(match[1] ?? 1);
    return Number.isFinite(factor) && factor > 0 ? factor : undefined;
}

/** "1 : 50", "2 : 1" */
export function formatScale(factor: number): string {
    const short = (value: number) => Number(value.toPrecision(6));
    return factor >= 1 ? `1 : ${short(factor)}` : `${short(1 / factor)} : 1`;
}

/**
 * Whether a part is drawn at real size. `ok`: its checks agree, and `factor` turns the
 * drawn size into the real one. `notToScale`: they disagree, so no factor is right.
 */
export type Scale =
    | { state: "ok"; factor: number; checks: ScaleCheck[]; source?: ScaleSource }
    | { state: "notToScale" | "notChecked"; checks: ScaleCheck[] };

/** Checks this close agree, and a factor this close to 1 is 1. */
const SCALE_TOLERANCE = 0.005;

/**
 * The scale the checks give: factor = written / measured, averaged. Undefined if there
 * are none, or if a size is not a number above zero (two taps on one point).
 */
export function scaleFrom(checks: readonly ScaleCheck[]): Scale | undefined {
    const valid = (mm: number) => Number.isFinite(mm) && mm > 0;
    if (checks.length === 0 || !checks.every((c) => valid(c.writtenMm) && valid(c.measuredMm))) {
        return undefined;
    }
    const factors = checks.map((c) => c.writtenMm / c.measuredMm);
    const average = factors.reduce((sum, f) => sum + f, 0) / factors.length;
    const spread = (Math.max(...factors) - Math.min(...factors)) / average;
    // The hair on top keeps exactly 0.5% inside, whatever the floating point does.
    const tolerance = SCALE_TOLERANCE + 1e-9;
    if (spread > tolerance) return { state: "notToScale", checks: [...checks] };
    const factor = Math.abs(average - 1) <= tolerance ? 1 : average;
    return { state: "ok", factor, checks: [...checks] };
}

/** The number typed for a written dimension: "6000", "6,000". Undefined if not above zero. */
export function parseWrittenMm(text: string): number | undefined {
    const typed = text.trim();
    // Commas only as thousands (6,000 or 1,20,000): "6,5" could mean 6.5, so it is refused.
    if (!/^(\d+|\d{1,3}(,\d{2,3})*,\d{3})(\.\d+)?$/.test(typed)) return undefined;
    const value = Number(typed.replaceAll(",", ""));
    return Number.isFinite(value) && value > 0 ? value : undefined;
}

/** The angle between two lines, 0 to 90 degrees, whichever way each was tapped. */
export function angleBetween(a: readonly [Point2, Point2], b: readonly [Point2, Point2]): number {
    const [ax, ay] = [a[1][0] - a[0][0], a[1][1] - a[0][1]];
    const [bx, by] = [b[1][0] - b[0][0], b[1][1] - b[0][1]];
    return (Math.atan2(Math.abs(ax * by - ay * bx), Math.abs(ax * bx + ay * by)) * 180) / Math.PI;
}

/** Whether two lines cross between their ends. Merely touching is not crossing. */
function cross(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
    const side = (p: Point2, q: Point2, r: Point2) =>
        Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** Whether the closed outline through the points, in their order, crosses itself. */
export function crossesItself(points: readonly Point2[]): boolean {
    const n = points.length;
    for (let i = 0; i < n; i++) {
        for (let j = i + 2; j < n; j++) {
            if (cross(points[i], points[i + 1], points[j], points[(j + 1) % n])) return true;
        }
    }
    return false;
}

/**
 * The order in which the corners go round the area, as indexes. Four corners tapped
 * crosswise can only mean one shape, so they are put in order. More that cross can mean
 * several: undefined, and the engineer has to tap them in order. An outline that crosses
 * itself has no right area, so it must never be used as tapped.
 */
export function aroundOrder(points: readonly Point2[]): number[] | undefined {
    const order = points.map((_, i) => i);
    if (!crossesItself(points)) return order;
    if (points.length !== 4) return undefined;
    // Swapping two neighbours uncrosses one pair of sides; one of the two swaps does it.
    return [
        [0, 2, 1, 3],
        [0, 1, 3, 2],
    ].find((o) => !crossesItself(o.map((i) => points[i])));
}

/** How big the points are along a line, and across it. */
export function extentAlong(points: readonly Point2[], line: readonly [Point2, Point2]): [number, number] {
    const length = distance(line[0], line[1]);
    if (points.length === 0 || length === 0) return [0, 0];
    const ux = (line[1][0] - line[0][0]) / length;
    const uy = (line[1][1] - line[0][1]) / length;
    const size = (of: (p: Point2) => number) => {
        let min = Number.POSITIVE_INFINITY;
        let max = Number.NEGATIVE_INFINITY;
        for (const p of points) {
            const v = of(p);
            min = Math.min(min, v);
            max = Math.max(max, v);
        }
        return max - min;
    };
    return [size(([x, y]) => x * ux + y * uy), size(([x, y]) => y * ux - x * uy)];
}

/**
 * Whether `from`'s check can stand for `to`. A beam is checked in one direction only,
 * which says nothing about an area's other direction.
 */
export function canReuse(from: Part, to: Part): boolean {
    return from.kind !== "beam" || to.kind === "beam";
}

/** The `ok` scales `part` may copy, one per factor, each with the first part that has it. */
export function reusableScales(
    part: Part,
    parts: readonly Part[],
): { name: string; scale: Extract<Scale, { state: "ok" }> }[] {
    const found = new Map<number, { name: string; scale: Extract<Scale, { state: "ok" }> }>();
    for (const other of parts) {
        const { name, scale } = other;
        if (other === part || scale?.state !== "ok" || !canReuse(other, part)) continue;
        if (!found.has(scale.factor)) found.set(scale.factor, { name, scale });
    }
    return [...found.values()];
}

/** What a part's drawn sizes are multiplied by: 1 unless its scale is known. */
export function factorOf(part: Part): number {
    return part.scale?.state === "ok" ? part.scale.factor : 1;
}

/** The part at its real size; as drawn if its scale is not known. */
export function correctedPart(part: Part): Part {
    const f = factorOf(part);
    if (f === 1) return part;
    return {
        ...part,
        ...(part.areaMm2 === undefined ? {} : { areaMm2: part.areaMm2 * f * f }),
        ...(part.perimeterMm === undefined ? {} : { perimeterMm: part.perimeterMm * f }),
        ...(part.lengthMm === undefined ? {} : { lengthMm: part.lengthMm * f }),
        points: part.points.map(([x, y]) => [x * f, y * f]),
    };
}

/** "×30", "×0.2" */
export function formatFactor(factor: number): string {
    return `×${factor >= 1000 ? Math.round(factor) : Number(factor.toPrecision(4))}`;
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

/** A beam's size is written beside its line, not on it: this far still counts, at real size. */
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
 *
 * Texts are where the drawing has them, so `parts` must be as drawn, not corrected.
 */
export function textsInPick(texts: readonly DrawingText[], parts: readonly Part[]): string[] {
    const belongs = (point: Point2) =>
        parts.some(
            (part) =>
                part.kind === "beam" &&
                part.points.length > 1 &&
                distanceToSegment(part.points[0], part.points[part.points.length - 1], point) <=
                    BEAM_TEXT_REACH_MM / factorOf(part),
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
 *
 * `parts` come as drawn. Each goes out at its real size if its scale check is `ok`, else
 * as drawn, with `scale` saying which and `drawnAreaMm2` or `drawnLengthMm` keeping the
 * size before correction.
 */
export function pickMessage(parts: readonly Part[], texts: readonly DrawingText[] = []) {
    const corrected = parts.map(correctedPart);
    return {
        type: "pick" as const,
        areaMm2: round(netAreaMm2(corrected)),
        lengthMm: round(totalLengthMm(corrected)),
        count: parts.length,
        // By the parts as drawn: the texts have not moved.
        texts: textsInPick(texts, parts),
        parts: corrected.map((part, i) => ({
            ...part,
            ...(part.areaMm2 === undefined ? {} : { areaMm2: round(part.areaMm2) }),
            ...(part.perimeterMm === undefined ? {} : { perimeterMm: round(part.perimeterMm) }),
            ...(part.lengthMm === undefined ? {} : { lengthMm: round(part.lengthMm) }),
            points: part.points.map(([x, y]) => [round(x), round(y)] as [number, number]),
            scale: scaleMessage(part.scale),
            ...drawnSize(parts[i]),
        })),
    };
}

function scaleMessage(scale: Scale = { state: "notChecked", checks: [] }): Scale {
    const checks = scale.checks.map((c) => ({
        writtenMm: tidy(c.writtenMm),
        measuredMm: tidy(c.measuredMm),
    }));
    return scale.state === "ok"
        ? {
              state: scale.state,
              factor: tidy(scale.factor),
              checks,
              ...(scale.source ? { source: scale.source } : {}),
          }
        : { state: scale.state, checks };
}

function drawnSize(part: Part): { drawnAreaMm2?: number; drawnLengthMm?: number } {
    if (part.kind === "beam")
        return part.lengthMm === undefined ? {} : { drawnLengthMm: tidy(part.lengthMm) };
    return part.areaMm2 === undefined ? {} : { drawnAreaMm2: tidy(part.areaMm2) };
}

/** Ten digits: a drawn size can be tiny (a file in metres read as mm), so not to 0.01. */
function tidy(value: number): number {
    return Number(value.toPrecision(10));
}

/** To 0.01 mm: far finer than a drawing is read, and no 5999.999999999999 in the message. */
function round(value: number): number {
    return Math.round(value * 100) / 100;
}
