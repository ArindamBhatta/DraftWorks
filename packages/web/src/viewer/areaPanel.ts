import { I18n, type I18nKeys, Logger, PubSub, UnitSetup, type XYZ } from "@draftworks/core";
import type { HostChannel } from "../civilSite";
import { button, el, swatch } from "./dom";
import {
    formatArea,
    formatLength,
    netAreaMm2,
    nextNumber,
    type Part,
    type PartSource,
    pickMessage,
    pointsToMm,
    polygonPerimeter,
    totalLengthMm,
} from "./measure";
import { firstChain, regionAt, visibleTexts } from "./objects";
import { Overlay, OverlayColors } from "./overlay";
import { tracedAreaMm2 } from "./units";
import type { Viewer } from "./viewer";

interface Entry {
    part: Part;
    overlay: Overlay;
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
 * In pick mode (`mode=pick`) the same total is CivilSite's pour: beams can be added, and
 * "Use this area" sends it back - see pickMessage.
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
                          button("civilsite.pick.use", this.send, "dw-primary"),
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
        this.render();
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
            value: (points) =>
                I18n.translate(
                    "civilsite.area{0}",
                    points.length >= 3 ? formatArea(tracedAreaMm2(points)) : "–",
                ),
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
        this.entries.push({ part, overlay });
        this.render();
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
        this.entries.push({ part, overlay });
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
        const parts = this.entries.map((e) => e.part);
        this.list.replaceChildren();
        if (parts.length === 0) {
            this.list.append(
                el("div", { className: "dw-empty", textContent: I18n.translate("civilsite.pick.empty") }),
            );
            return;
        }
        for (const entry of this.entries) {
            const { part } = entry;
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
            if (part.perimeterMm !== undefined) {
                name.append(el("span", { className: "dw-sub", textContent: formatLength(part.perimeterMm) }));
            }
            this.list.append(
                el(
                    "div",
                    { className: "dw-row" },
                    name,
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

    private readonly send = () => {
        const parts = this.entries.map((e) => e.part);
        if (parts.length === 0) {
            PubSub.default.pub("showToast", "toast.civilsite.nothingPicked");
            return;
        }
        const message = JSON.stringify(pickMessage(parts, this.drawingTexts()));
        if (this.channel) this.channel.postMessage(message);
        else Logger.info(`pick (no CivilSite channel): ${message}`);
        PubSub.default.pub("showToast", "toast.civilsite.sent");
    };
}
