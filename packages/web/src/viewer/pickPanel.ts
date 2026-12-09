import { I18n, type I18nKeys, Logger, PubSub, UnitSetup, type XYZ } from "@draftworks/core";
import type { HostChannel } from "../civilSite";
import { button, el, swatch } from "./dom";
import {
    formatArea,
    formatLength,
    netAreaMm2,
    nextNumber,
    type Part,
    type PartKind,
    pickMessage,
    pointsToMm,
    totalLengthMm,
} from "./measure";
import { Overlay, OverlayColors } from "./overlay";
import { tracedAreaMm2 } from "./units";
import type { Viewer } from "./viewer";

const LABELS: Record<PartKind, I18nKeys> = {
    area: "civilsite.pick.area",
    opening: "civilsite.pick.opening",
    beam: "civilsite.pick.beam",
};

interface Entry {
    part: Part;
    overlay: Overlay;
}

/**
 * Pick mode (`mode=pick`): build the pour from areas, openings and beams, then send
 * it to CivilSite with "Use this area". Every part stays drawn in its colour.
 */
export class PickPanel {
    private readonly entries: Entry[] = [];
    private readonly start: HTMLButtonElement;
    private readonly panel: HTMLElement;
    private readonly list = el("div", { className: "dw-list" });
    private expanded = false;
    private hidden = false;

    constructor(
        readonly viewer: Viewer,
        readonly channel: HostChannel | undefined,
    ) {
        this.start = button("civilsite.pick.start", () => this.expand(true), "dw-start");
        this.panel = el(
            "div",
            { className: "dw-panel" },
            el(
                "div",
                { className: "dw-panel-head" },
                el("span", { textContent: I18n.translate("civilsite.pick.title") }),
                button("civilsite.pick.hide", () => this.expand(false)),
            ),
            this.list,
            el(
                "div",
                { className: "dw-actions" },
                button("civilsite.pick.addArea", () => void this.addArea("area")),
                button("civilsite.pick.addOpening", () => void this.addArea("opening")),
                button("civilsite.pick.addBeam", () => void this.addBeam()),
            ),
            el("div", { className: "dw-actions" }, button("civilsite.pick.use", this.send, "dw-primary")),
        );
        document.body.append(this.start, this.panel);
        this.render();
        this.update();
    }

    /** Hidden while a tool runs, so the drawing is free to tap. */
    setHidden(hidden: boolean) {
        this.hidden = hidden;
        this.update();
    }

    private expand(expanded: boolean) {
        this.expanded = expanded;
        this.update();
    }

    private update() {
        this.start.style.display = !this.hidden && !this.expanded ? "" : "none";
        this.panel.style.display = !this.hidden && this.expanded ? "" : "none";
    }

    private nameFor(kind: PartKind) {
        const label = I18n.translate(LABELS[kind]);
        return `${label} ${nextNumber(
            this.entries.map((e) => e.part),
            kind,
            label,
        )}`;
    }

    private async addArea(kind: "area" | "opening") {
        const color = kind === "area" ? OverlayColors.area : OverlayColors.opening;
        const points = await this.viewer.trace("polygon", color);
        const view = this.viewer.view;
        if (!view || !points || points.length < 3) return;
        const mm = UnitSetup.millimetresPerUnit();
        this.add(
            {
                kind,
                name: this.nameFor(kind),
                areaMm2: tracedAreaMm2(points),
                points: pointsToMm(
                    points.map((p) => [p.x, p.y]),
                    mm,
                ),
            },
            points,
            true,
            color,
        );
    }

    private async addBeam() {
        const beam = await this.viewer.pickBeam();
        if (!beam) return;
        const mm = UnitSetup.millimetresPerUnit();
        this.add(
            {
                kind: "beam",
                name: this.nameFor("beam"),
                lengthMm: beam.lengthMm,
                points: pointsToMm(
                    beam.ends.map((p) => [p.x, p.y]),
                    mm,
                ),
            },
            beam.ends,
            false,
            OverlayColors.beam,
        );
    }

    private add(part: Part, points: XYZ[], closed: boolean, color: number) {
        const view = this.viewer.view;
        if (!view) return;
        const overlay = new Overlay(view.document);
        overlay.show(points, closed, color);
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
            const color = part.kind === "area" ? "#1e88e5" : part.kind === "opening" ? "#e53935" : "#43a047";
            const size =
                part.kind === "beam"
                    ? formatLength(part.lengthMm ?? 0)
                    : `${part.kind === "opening" ? "−" : ""}${formatArea(part.areaMm2 ?? 0)}`;
            const x = el("button", {
                type: "button",
                className: "dw-btn dw-x dw-danger",
                textContent: "×",
                onclick: () => this.remove(entry),
            });
            this.list.append(
                el(
                    "div",
                    { className: "dw-row" },
                    el("span", { className: "dw-name" }, swatch(color), part.name),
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

    private readonly send = () => {
        const parts = this.entries.map((e) => e.part);
        if (parts.length === 0) {
            PubSub.default.pub("showToast", "toast.civilsite.nothingPicked");
            return;
        }
        const message = JSON.stringify(pickMessage(parts));
        if (this.channel) this.channel.postMessage(message);
        else Logger.info(`pick (no CivilSite channel): ${message}`);
        PubSub.default.pub("showToast", "toast.civilsite.sent");
    };
}
