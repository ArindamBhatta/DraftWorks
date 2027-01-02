import { I18n, type I18nKeys, Logger, PubSub, UnitSetup, type XYZ } from "@draftworks/core";
import type { HostChannel } from "../civilSite";
import { button, el, swatch } from "./dom";
import {
    angleBetween,
    aroundOrder,
    canReuse,
    correctedPart,
    distance,
    extentAlong,
    factorOf,
    formatArea,
    formatFactor,
    formatLength,
    formatScale,
    NO_SCALE,
    netAreaMm2,
    nextNumber,
    type Part,
    type PartSource,
    type Point2,
    parseScale,
    parseWrittenMm,
    pickMessage,
    pointsToMm,
    polygonPerimeter,
    reusableScales,
    type Scale,
    type ScaleCheck,
    scaleFrom,
    totalLengthMm,
    typedScale,
} from "./measure";
import { dimensionEnds, firstChain, regionAt, visibleTexts } from "./objects";
import { Overlay, OverlayColors } from "./overlay";
import { tracedAreaMm2 } from "./units";
import type { Viewer } from "./viewer";

interface Entry {
    part: Part;
    overlay: Overlay;
    /** Its whole outline as world segments, to show which part is being checked. */
    outline: number[];
}

/** A dimension within this many degrees of the wanted direction is in that direction. */
const DIRECTION_TOLERANCE = 10;

type Line2 = [Point2, Point2];

/** One dimension checked, or why there is none. */
type Checked = { check: ScaleCheck; line: Line2 } | "none" | "cancel";

/** The points as world segments, as Region.outline has them. */
function segmentsThrough(points: readonly XYZ[], closed: boolean): number[] {
    const segments: number[] = [];
    const count = closed ? points.length : points.length - 1;
    for (let i = 0; i < count; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        segments.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
    return segments;
}

const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

function colorOf(part: Part): number {
    if (part.kind === "beam") return OverlayColors.beam;
    if (part.kind === "opening") return OverlayColors.opening;
    return part.source === "hatch" ? OverlayColors.cast : OverlayColors.area;
}

/**
 * The Area chip: AutoCAD's AREA as a running total. Choose Add or Subtract, then add a
 * part by its **Corners** (tapped one by one), by **Object** (tap inside a closed
 * polyline, circle or region, or on its outline) or by **Hatch** (tap inside a hatch -
 * concrete already cast). Every part stays drawn in its colour, and the net area sums
 * them, subtracted ones taken off.
 *
 * In pick mode (`mode=pick`, `mode=bbs`) the same total is CivilSite's pour or bar
 * bending schedule: beams can be added, and "Use this area" sends it back - see
 * pickMessage. A drawing may not be drawn at real size, so CivilSite's engineer says its
 * scale before anything is picked (`scale=ask`); with an older CivilSite each part is checked
 * against written dimensions instead.
 */
export class AreaPanel {
    private readonly entries: Entry[] = [];
    private readonly panel: HTMLElement;
    private readonly list = el("div", { className: "dw-list" });
    private readonly addButton: HTMLButtonElement;
    private readonly subtractButton: HTMLButtonElement;
    private subtract = false;
    expanded = false;
    private hidden = false;
    /** With `scale=ask`: the whole drawing's scale, once the engineer has said it. */
    private scale: Scale | undefined;
    private asking = false;

    constructor(
        readonly viewer: Viewer,
        readonly pick: boolean,
        readonly channel: HostChannel | undefined,
    ) {
        this.addButton = button("phone.area.add", () => this.setSubtract(false));
        this.subtractButton = button("phone.area.subtract", () => this.setSubtract(true));
        const tools = [
            button("phone.area.corners", () => void this.addCorners()),
            button("phone.area.object", () => void this.addRegion("object")),
            button("phone.area.hatch", () => void this.addRegion("hatch")),
            ...(pick ? [button("phone.area.beam", () => void this.addBeam())] : []),
        ];
        this.panel = el(
            "div",
            { className: "dw-panel" },
            el(
                "div",
                { className: "dw-panel-head" },
                el("span", { textContent: I18n.translate("civilsite.pick.title") }),
                button("civilsite.pick.hide", () => this.expand(false)),
            ),
            el("div", { className: "dw-actions dw-mode" }, this.addButton, this.subtractButton),
            this.list,
            el("div", { className: "dw-actions" }, ...tools),
            ...(pick
                ? [
                      el(
                          "div",
                          { className: "dw-actions" },
                          button("civilsite.pick.use", () => void this.send(), "dw-primary"),
                      ),
                  ]
                : []),
        );
        document.body.append(this.panel);
        this.setSubtract(false);
        this.render();
        this.update();
    }

    /** Hidden while a tool runs, so the drawing is free to tap. */
    setHidden(hidden: boolean) {
        this.hidden = hidden;
        this.update();
    }

    expand(expanded: boolean) {
        this.expanded = expanded;
        this.update();
    }

    /** A new drawing: what was added belonged to the old one. */
    reset() {
        for (const entry of this.entries) entry.overlay.clear(false);
        this.entries.length = 0;
        this.scale = undefined;
        this.render();
    }

    /** A drawing has opened: its scale comes before any area. */
    start() {
        if (this.asksScale) void this.askScale();
    }

    private get asksScale() {
        return this.pick && this.viewer.options.askScale === true;
    }

    /** What drawn lengths are multiplied by: 1 until the engineer gives a scale. */
    get factor(): number {
        return this.scale?.state === "ok" ? this.scale.factor : 1;
    }

    private update() {
        this.panel.style.display = !this.hidden && this.expanded ? "" : "none";
    }

    private setSubtract(subtract: boolean) {
        this.subtract = subtract;
        this.addButton.classList.toggle("dw-on", !subtract);
        this.subtractButton.classList.toggle("dw-on", subtract);
    }

    private get kind() {
        return this.subtract ? ("opening" as const) : ("area" as const);
    }

    private nameFor(source: PartSource | "beam") {
        const key: I18nKeys =
            source === "beam"
                ? "civilsite.pick.beam"
                : source === "hatch"
                  ? "civilsite.pick.cast"
                  : this.subtract
                    ? "civilsite.pick.opening"
                    : "civilsite.pick.area";
        const label = I18n.translate(key);
        return `${label} ${nextNumber(
            this.entries.map((e) => e.part),
            label,
        )}`;
    }

    private async addCorners() {
        const kind = this.kind;
        const color = kind === "area" ? OverlayColors.area : OverlayColors.opening;
        const traced = await this.viewer.trace({
            shape: "polygon",
            color,
            tip: "civilsite.tip.corners",
            value: (points) => {
                const order =
                    points.length >= 3 ? aroundOrder(points.map((p) => [p.x, p.y] as const)) : undefined;
                const area = order && tracedAreaMm2(order.map((k) => points[k])) * this.factor ** 2;
                return I18n.translate("civilsite.area{0}", area === undefined ? "–" : formatArea(area));
            },
        });
        const points = traced?.points;
        if (!points || points.length < 3) return;
        const mm = pointsToMm(
            points.map((p) => [p.x, p.y]),
            UnitSetup.millimetresPerUnit(),
        );
        const part: Part = {
            kind,
            name: this.nameFor("corners"),
            source: "corners",
            areaMm2: tracedAreaMm2(points),
            perimeterMm: polygonPerimeter(mm),
            points: mm,
        };
        this.addTraced(part, points, true);
    }

    /** Object or Hatch: one tap, inside the shape or on its outline. */
    private async addRegion(source: "object" | "hatch") {
        const kind = this.kind;
        const view = this.viewer.view;
        const tapped = await this.viewer.trace({
            shape: "point",
            color: OverlayColors.measure,
            tip: source === "hatch" ? "phone.tip.hatch" : "phone.tip.region",
            free: true,
        });
        const point = tapped?.points[0];
        if (!view || !point) return;
        const region = regionAt(view, point, source === "hatch");
        if (!region) {
            PubSub.default.pub(
                "showToast",
                source === "hatch" ? "toast.civilsite.noHatch" : "toast.civilsite.noRegion",
            );
            return;
        }
        const mm = UnitSetup.millimetresPerUnit();
        const outline2: number[] = [];
        for (let i = 0; i + 2 < region.outline.length; i += 3) {
            outline2.push(region.outline[i], region.outline[i + 1]);
        }
        const part: Part = {
            kind,
            name: this.nameFor(source),
            source,
            areaMm2: region.areaMm2,
            perimeterMm: region.perimeterMm,
            points: pointsToMm(firstChain(outline2), mm),
        };
        const overlay = new Overlay(view.document);
        overlay.showSegments(region.outline, colorOf(part));
        this.addEntry({ part, overlay, outline: region.outline });
    }

    private async addBeam() {
        const beam = await this.viewer.pickBeam();
        if (!beam) return;
        this.addTraced(
            {
                kind: "beam",
                name: this.nameFor("beam"),
                lengthMm: beam.lengthMm,
                points: pointsToMm(
                    beam.ends.map((p) => [p.x, p.y]),
                    UnitSetup.millimetresPerUnit(),
                ),
            },
            beam.ends,
            false,
        );
    }

    private addTraced(part: Part, points: XYZ[], closed: boolean) {
        const view = this.viewer.view;
        if (!view) return;
        const overlay = new Overlay(view.document);
        overlay.show(points, closed, colorOf(part));
        this.addEntry({ part, overlay, outline: segmentsThrough(points, closed) });
    }

    private addEntry(entry: Entry) {
        if (this.asksScale) entry.part.scale = this.scale;
        this.entries.push(entry);
        this.render();
    }

    private remove(entry: Entry) {
        const i = this.entries.indexOf(entry);
        if (i < 0) return;
        this.entries.splice(i, 1);
        entry.overlay.clear();
        this.render();
    }

    private render() {
        const parts = this.entries.map((e) => correctedPart(e.part));
        this.list.replaceChildren(...this.scaleRow());
        if (parts.length === 0) {
            this.list.append(
                el("div", { className: "dw-empty", textContent: I18n.translate("civilsite.pick.empty") }),
            );
            return;
        }
        for (const entry of this.entries) {
            const part = correctedPart(entry.part);
            const size =
                part.kind === "beam"
                    ? formatLength(part.lengthMm ?? 0)
                    : `${part.kind === "opening" ? "−" : "+"}${formatArea(part.areaMm2 ?? 0)}`;
            const x = el("button", {
                type: "button",
                className: "dw-btn dw-x dw-danger",
                textContent: "×",
                onclick: () => this.remove(entry),
            });
            const name = el("span", { className: "dw-name" }, swatch(hex(colorOf(part))), part.name);
            // With a scale given by hand, the two sides say at once if it was the right one.
            const sub =
                part.kind === "beam" || part.perimeterMm === undefined
                    ? undefined
                    : this.asksScale
                      ? this.sides(entry)
                      : formatLength(part.perimeterMm);
            if (sub) name.append(el("span", { className: "dw-sub", textContent: sub }));
            this.list.append(
                el(
                    "div",
                    { className: "dw-row" },
                    name,
                    ...this.scaleState(entry),
                    el("span", { className: "dw-size", textContent: size }),
                    x,
                ),
            );
        }
        const total = (label: I18nKeys, value: string) =>
            el(
                "div",
                { className: "dw-row dw-total" },
                el("span", { className: "dw-name", textContent: I18n.translate(label) }),
                el("span", { className: "dw-size", textContent: value }),
            );
        this.list.append(total("civilsite.pick.net", formatArea(netAreaMm2(parts))));
        if (parts.some((p) => p.kind === "beam")) {
            this.list.append(total("civilsite.pick.beams", formatLength(totalLengthMm(parts))));
        }
    }

    /** The row's scale: ×30, Not to scale, Not checked. Tapping it clears the check. */
    private scaleState(entry: Entry): HTMLElement[] {
        const { scale } = entry.part;
        if (!scale || this.asksScale) return [];
        const text =
            scale.state === "ok"
                ? formatFactor(scale.factor)
                : I18n.translate(
                      scale.state === "notToScale"
                          ? "civilsite.scale.notToScale"
                          : "civilsite.scale.notChecked",
                  );
        return [
            el("button", {
                type: "button",
                className: `dw-btn dw-scale${scale.state === "ok" ? "" : " dw-danger"}`,
                textContent: text,
                onclick: () => {
                    entry.part.scale = undefined;
                    this.render();
                },
            }),
        ];
    }

    // ------------------------------------------------------------ scale=ask

    /** "Scale 1 : 50" or "No scale" over the parts, with Change. */
    private scaleRow(): HTMLElement[] {
        const { scale } = this;
        if (!this.asksScale || scale?.state !== "ok") return [];
        const text =
            scale.source === "none"
                ? I18n.translate("civilsite.scale.noScale")
                : I18n.translate("civilsite.scale.is{0}", formatScale(scale.factor));
        return [
            el(
                "div",
                { className: "dw-row" },
                el("span", { className: "dw-name", textContent: text }),
                button("civilsite.scale.change", () => void this.askScale(), "dw-scale"),
            ),
        ];
    }

    /** One scale for the whole drawing, also for what is already picked. */
    private setScale(scale: Scale) {
        this.scale = scale;
        for (const entry of this.entries) entry.part.scale = scale;
        this.render();
    }

    /**
     * Asks whether the drawing has a scale, and which. The drawing can be moved meanwhile,
     * to find where it is written. `typeIt` goes straight to the number.
     */
    private async askScale(typeIt = false): Promise<void> {
        if (this.asking) return;
        this.asking = true;
        this.viewer.clearResult();
        try {
            await this.viewer.run(async () => {
                for (let typing = typeIt; ; typing = false) {
                    const answer = typing ? "yes" : await this.askHasScale();
                    if (answer === "keep") return;
                    if (answer === "no") {
                        this.setScale(NO_SCALE);
                        return;
                    }
                    const factor = await this.askFactor();
                    if (factor === "back") continue;
                    this.setScale(typedScale(factor));
                    return;
                }
            }, true);
        } finally {
            this.asking = false;
        }
    }

    private askHasScale() {
        return this.viewer.ask<"yes" | "no" | "keep">(
            I18n.translate("civilsite.scale.has"),
            I18n.translate("civilsite.scale.has.tip"),
            [
                { label: "civilsite.scale.no", answer: () => "no" },
                { label: "civilsite.scale.yes", answer: () => "yes", className: "dw-primary" },
                // Only once there is an answer to keep.
                ...(this.scale
                    ? [
                          {
                              label: "civilsite.cancel" as const,
                              answer: () => "keep" as const,
                              className: "dw-danger",
                          },
                      ]
                    : []),
            ],
        );
    }

    private askFactor() {
        const input = el("input", {
            type: "text",
            inputMode: "decimal",
            autocomplete: "off",
            className: "dw-input",
            placeholder: "50",
        });
        return this.viewer.ask<number | "back">(
            I18n.translate("civilsite.scale.which"),
            I18n.translate("civilsite.scale.which.tip"),
            [
                {
                    label: "civilsite.scale.ok",
                    className: "dw-primary",
                    answer: () => {
                        const factor = parseScale(input.value);
                        if (factor === undefined) {
                            PubSub.default.pub("showToast", "toast.civilsite.scaleFactor");
                        }
                        return factor;
                    },
                },
                { label: "civilsite.scale.back", answer: () => "back" },
            ],
            input,
        );
    }

    /**
     * "Is this the real size?" for a scale typed by hand, on the largest part. "1 : 50" is
     * often only how the sheet is printed, over lines drawn at real size, and the area would
     * then come out 2500 times too big. False if the engineer cancelled.
     */
    private async confirmScale(): Promise<boolean> {
        while (this.scale?.state === "ok" && this.scale.source === "typed") {
            const entry = this.largest();
            const view = this.viewer.view;
            if (!entry || !view) return false;
            const highlight = new Overlay(view.document);
            highlight.showSegments(entry.outline, OverlayColors.measure);
            const part = correctedPart(entry.part);
            const size =
                part.kind === "beam"
                    ? formatLength(part.lengthMm ?? 0)
                    : `${this.sides(entry)}, ${formatArea(part.areaMm2 ?? 0)}`;
            const answer = await this.viewer.run(
                () =>
                    this.viewer.ask<"yes" | "change" | "cancel">(
                        `${part.name}: ${size}`,
                        I18n.translate("civilsite.scale.isReal"),
                        [
                            { label: "civilsite.scale.yes", answer: () => "yes", className: "dw-primary" },
                            { label: "civilsite.scale.noChange", answer: () => "change" },
                            { label: "civilsite.cancel", answer: () => "cancel", className: "dw-danger" },
                        ],
                    ),
                true,
            );
            highlight.clear();
            if (answer === "yes") return true;
            if (answer === "cancel") return false;
            await this.askScale(true);
        }
        return this.scale !== undefined;
    }

    /** The biggest area; with beams only, the longest one. */
    private largest(): Entry | undefined {
        const size = ({ part }: Entry) => (part.kind === "beam" ? 0 : (part.areaMm2 ?? 0));
        const length = ({ part }: Entry) => part.lengthMm ?? 0;
        return [...this.entries].sort((a, b) => size(b) - size(a) || length(b) - length(a))[0];
    }

    /** "6.00 m × 4.50 m", along its longest straight edge and across it. */
    private sides(entry: Entry): string {
        const o = entry.outline;
        let longest: Line2 = [
            [0, 0],
            [1, 0],
        ];
        let length = 0;
        for (let i = 0; i + 5 < o.length; i += 6) {
            const edge: Line2 = [
                [o[i], o[i + 1]],
                [o[i + 3], o[i + 4]],
            ];
            const d = distance(edge[0], edge[1]);
            if (d > length) [longest, length] = [edge, d];
        }
        return this.extent(entry, entry.part, longest);
    }

    /** How long the part is along a line and how wide across it, at real size. */
    private extent(entry: Entry, part: Part, along: Line2): string {
        const k = UnitSetup.millimetresPerUnit() * factorOf(part);
        const points: Point2[] = [];
        for (let i = 0; i + 2 < entry.outline.length; i += 3) {
            points.push([entry.outline[i], entry.outline[i + 1]]);
        }
        const [length, width] = extentAlong(points, along);
        return `${formatLength(length * k)} × ${formatLength(width * k)}`;
    }

    // ------------------------------------------------------------ scale check

    /**
     * Checks every part that has no scale yet. False if the engineer cancelled; the parts
     * already checked keep their scale.
     */
    private async checkScales(): Promise<boolean> {
        for (const entry of [...this.entries]) {
            // Filled in meanwhile by "use for all parts".
            if (entry.part.scale) continue;
            const copied = await this.askCopy(entry);
            if (copied === "cancel") return false;
            if (copied !== "check") {
                entry.part.scale = copied;
                this.render();
                continue;
            }
            const scale = await this.checkScale(entry);
            // Cancelled, or another drawing was opened meanwhile.
            if (!scale || !this.entries.includes(entry)) return false;
            entry.part.scale = scale;
            if (scale.state === "ok") {
                const all = await this.askSameView(entry);
                if (all === "cancel") {
                    this.render();
                    return false;
                }
                if (all === "all") {
                    for (const other of this.othersFor(entry)) other.part.scale = scale;
                }
            }
            this.render();
        }
        return true;
    }

    /**
     * Offers the scale of a part already checked, to be copied whole. Two checks of one
     * view can give 30 and 30.05, and then the corners two slabs share no longer meet -
     * which is how CivilSite finds their common line. "check" to check this part itself.
     */
    private async askCopy(entry: Entry): Promise<Scale | "check" | "cancel"> {
        const found = reusableScales(
            entry.part,
            this.entries.map((e) => e.part),
        );
        if (found.length === 0) return "check";
        const [{ name, scale }] = found;
        const one = found.length === 1;
        return this.viewer.ask<Scale | "check" | "cancel">(
            entry.part.name,
            one
                ? I18n.translate("civilsite.scale.sameAs{0}{1}", name, formatFactor(scale.factor))
                : I18n.translate("civilsite.scale.sameAsWhich"),
            [
                ...found.map((f) => ({
                    ...(one
                        ? { label: "civilsite.scale.yes" as const, className: "dw-primary" }
                        : {
                              label: "civilsite.scale.use{0}{1}" as const,
                              args: [f.name, formatFactor(f.scale.factor)],
                          }),
                    answer: () => f.scale,
                })),
                { label: "civilsite.scale.again", answer: () => "check" },
                { label: "civilsite.cancel", answer: () => "cancel", className: "dw-danger" },
            ],
        );
    }

    /**
     * The unchecked parts this one's scale can stand for.
     */
    private othersFor(entry: Entry): Entry[] {
        return this.entries.filter((e) => e !== entry && !e.part.scale && canReuse(entry.part, e.part));
    }

    /** One sheet can hold a plan and an enlarged detail, so this is asked, not assumed. */
    private async askSameView(entry: Entry): Promise<"all" | "one" | "cancel"> {
        if (this.othersFor(entry).length === 0) return "one";
        return this.viewer.ask<"all" | "one" | "cancel">(
            entry.part.name,
            I18n.translate("civilsite.scale.sameView"),
            [
                { label: "civilsite.scale.all", answer: () => "all" },
                { label: "civilsite.scale.one", answer: () => "one" },
                { label: "civilsite.cancel", answer: () => "cancel", className: "dw-danger" },
            ],
        );
    }

    /** One part's scale, with the part highlighted meanwhile. Undefined if cancelled. */
    private async checkScale(entry: Entry): Promise<Scale | undefined> {
        const view = this.viewer.view;
        if (!view) return undefined;
        const highlight = new Overlay(view.document);
        highlight.showSegments(entry.outline, OverlayColors.measure);
        try {
            while (true) {
                const scale = await this.checkOnce(entry);
                if (scale !== "again") return scale;
            }
        } finally {
            highlight.clear();
        }
    }

    private async checkOnce(entry: Entry): Promise<Scale | "again" | undefined> {
        const { part } = entry;
        const beam = part.kind === "beam";
        const wanted = beam ? 1 : 2;
        const checks: ScaleCheck[] = [];
        let first: Line2 | undefined;
        while (checks.length < wanted) {
            const checked = await this.checkDimension(part, first);
            if (checked === "cancel") return undefined;
            if (checked === "none") return { state: "notChecked", checks };
            checks.push(checked.check);
            first ??= checked.line;
        }
        const scale = scaleFrom(checks);
        if (!scale || !first) return "again";

        const again = { label: "civilsite.scale.again" as const, answer: () => "again" as const };
        const cancel = {
            label: "civilsite.cancel" as const,
            answer: () => "cancel" as const,
            className: "dw-danger",
        };
        const answer =
            scale.state === "ok"
                ? await this.viewer.ask<"use" | "again" | "cancel">(
                      `${part.name}: ${I18n.translate(
                          "civilsite.scale.confirm{0}{1}",
                          formatFactor(scale.factor),
                          this.realSize(entry, scale, first),
                      )}`,
                      I18n.translate("civilsite.scale.isReal"),
                      [
                          { label: "civilsite.scale.yes", answer: () => "use", className: "dw-primary" },
                          again,
                          cancel,
                      ],
                  )
                : await this.viewer.ask<"use" | "again" | "cancel">(
                      part.name,
                      I18n.translate("civilsite.scale.bad"),
                      [
                          { ...again, className: "dw-primary" },
                          { label: "civilsite.scale.sendAnyway", answer: () => "use" },
                          cancel,
                      ],
                  );
        if (answer === "cancel") return undefined;
        return answer === "again" ? "again" : scale;
    }

    /** "6.00 m × 4.50 m, 27.00 m²", or a beam's "6.00 m". Along the checked dimension. */
    private realSize(entry: Entry, scale: Scale, along: Line2): string {
        const part = correctedPart({ ...entry.part, scale });
        if (part.kind === "beam") return formatLength(part.lengthMm ?? 0);
        return `${this.extent(entry, part, along)}, ${formatArea(part.areaMm2 ?? 0)}`;
    }

    /**
     * Two taps on a written dimension, then its number. `first` is the dimension already
     * checked: this one has to be across it. A beam's has to be along the beam.
     */
    private async checkDimension(part: Part, first: Line2 | undefined): Promise<Checked> {
        const tip: I18nKeys =
            part.kind === "beam"
                ? "civilsite.scale.beam{0}"
                : first
                  ? "civilsite.scale.second{0}"
                  : "civilsite.scale.first{0}";
        const document = this.viewer.view?.document;
        const snapPoints = document ? dimensionEnds(document) : [];
        while (true) {
            let none = false;
            const traced = await this.viewer.trace({
                shape: "line",
                color: OverlayColors.measure,
                tip: "civilsite.tip.point1",
                snapPoints,
                value: () => I18n.translate(tip, part.name),
                extra: (tracer) => [
                    button("civilsite.scale.none", () => {
                        none = true;
                        tracer.cancel();
                    }),
                ],
            });
            if (none) return "none";
            if (!traced || traced.points.length !== 2) return "cancel";
            const [a, b] = pointsToMm(
                traced.points.map((p) => [p.x, p.y]),
                UnitSetup.millimetresPerUnit(),
            );
            const line: Line2 = [a, b];
            const measuredMm = distance(a, b);
            if (measuredMm <= 0) {
                PubSub.default.pub("showToast", "toast.civilsite.samePoint");
                continue;
            }
            const wrong = wrongDirection(part, first, line);
            if (wrong) {
                PubSub.default.pub("showToast", wrong);
                continue;
            }
            const writtenMm = await this.askWritten(part, traced.points);
            return writtenMm === "cancel" ? "cancel" : { check: { writtenMm, measuredMm }, line };
        }
    }

    /** The number on the drawing. Never pre-filled: it has to be read, not agreed with. */
    private async askWritten(part: Part, ends: XYZ[]): Promise<number | "cancel"> {
        const view = this.viewer.view;
        if (!view) return "cancel";
        const mark = new Overlay(view.document);
        mark.show(ends, false, OverlayColors.measure);
        const input = el("input", {
            type: "text",
            inputMode: "decimal",
            autocomplete: "off",
            className: "dw-input",
            placeholder: "mm",
        });
        try {
            return await this.viewer.ask<number | "cancel">(
                part.name,
                I18n.translate("civilsite.scale.written"),
                [
                    {
                        label: "civilsite.scale.ok",
                        className: "dw-primary",
                        answer: () => {
                            const mm = parseWrittenMm(input.value);
                            if (mm === undefined) {
                                PubSub.default.pub("showToast", "toast.civilsite.scaleNumber");
                            }
                            return mm;
                        },
                    },
                    { label: "civilsite.cancel", answer: () => "cancel", className: "dw-danger" },
                ],
                input,
            );
        } finally {
            mark.clear();
        }
    }

    /** The drawing's texts and where they are, so the pick can take its own. */
    private drawingTexts() {
        const document = this.viewer.view?.document;
        if (!document) return [];
        const mm = UnitSetup.millimetresPerUnit();
        return visibleTexts(document).map((text) => ({
            content: text.content,
            point: [text.position.x * mm, text.position.y * mm] as const,
        }));
    }

    private readonly send = async () => {
        if (this.viewer.busy) return;
        if (this.entries.length === 0) {
            PubSub.default.pub("showToast", "toast.civilsite.nothingPicked");
            return;
        }
        if (this.asksScale) {
            if (!this.scale) await this.askScale();
            if (!(await this.confirmScale())) return;
        } else if (this.entries.some((e) => !e.part.scale)) {
            const checked = await this.viewer.run(() => this.checkScales());
            if (!checked) return;
        }
        const parts = this.entries.map((e) => e.part);
        const message = JSON.stringify(pickMessage(parts, this.drawingTexts()));
        if (this.channel) this.channel.postMessage(message);
        else Logger.info(`pick (no CivilSite channel): ${message}`);
        PubSub.default.pub("showToast", "toast.civilsite.sent");
    };
}

/** What to say if the dimension runs the wrong way; undefined if it is fine. */
function wrongDirection(part: Part, first: Line2 | undefined, line: Line2): I18nKeys | undefined {
    if (part.kind === "beam") {
        const [start, end] = [part.points[0], part.points.at(-1)];
        if (!start || !end) return undefined;
        // A bent or curved beam has no one direction to hold the dimension to.
        if (distance(start, end) < (part.lengthMm ?? 0) * 0.99) return undefined;
        return angleBetween([start, end], line) > DIRECTION_TOLERANCE
            ? "toast.civilsite.scaleAlongBeam"
            : undefined;
    }
    return first && angleBetween(first, line) < 90 - DIRECTION_TOLERANCE
        ? "toast.civilsite.scaleOtherWay"
        : undefined;
}
