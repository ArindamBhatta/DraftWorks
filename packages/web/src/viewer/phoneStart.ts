import { I18n, type I18nKeys, type IApplication } from "@draftworks/core";
import { openForMeasuring } from "../civilSite";
import { button, el } from "./dom";
import { useViewerCss } from "./viewerStyle";

/**
 * Whether DraftWorks is on a phone: a small screen worked by a finger. Measured on the
 * short side, so a phone turned sideways still counts. A tablet does not, and neither
 * does a phone on "Desktop site", which gives the page a wide desktop viewport - that
 * is how someone who really wants to draw on a phone gets the full editor.
 */
export function isPhoneScreen(win: Window = window): boolean {
    const shortSide = Math.min(win.innerWidth, win.innerHeight);
    return shortSide < 600 && win.matchMedia?.("(pointer: coarse)").matches === true;
}

/**
 * What DraftWorks asks first on a phone. People open a drawing on a phone to read it
 * and measure it, not to draw, so the first question is which drawing:
 *
 * - "Open drawing" - pick a DWG or DXF; it opens in the phone viewer (`onOpened`).
 * - "No" - a second sheet says to switch the browser to Desktop site to draw. Closing
 *   it leaves the full editor, as it is today.
 */
export class PhoneStart {
    private readonly backdrop = el("div", { className: "dw-backdrop" });
    private readonly sheet = el("div", { className: "dw-sheet" });
    private readonly picker = el("input", { type: "file", accept: ".dwg,.dxf" });
    private busy = false;

    constructor(
        readonly app: IApplication,
        readonly onOpened: () => void,
    ) {
        useViewerCss();
        this.picker.style.display = "none";
        this.picker.onchange = () => void this.open();
        document.body.append(this.backdrop, this.sheet, this.picker);
        this.askForDrawing();
    }

    private show(title: I18nKeys, body: I18nKeys, error: I18nKeys | undefined, ...actions: HTMLElement[]) {
        this.sheet.replaceChildren(
            el("div", { className: "dw-title", textContent: I18n.translate(title) }),
            el("div", { className: "dw-body", textContent: I18n.translate(body) }),
            ...(error ? [el("div", { className: "dw-error", textContent: I18n.translate(error) })] : []),
            el("div", { className: "dw-actions" }, ...actions),
        );
    }

    private askForDrawing(error?: I18nKeys) {
        this.show(
            "phone.start.title",
            "phone.start.body",
            error,
            button("phone.start.no", () => this.suggestDesktopSite()),
            button("phone.start.open", () => this.picker.click(), "dw-primary"),
        );
    }

    private suggestDesktopSite() {
        this.show(
            "phone.desktop.title",
            "phone.desktop.body",
            undefined,
            button("phone.desktop.close", () => this.close()),
            button("phone.start.open", () => this.picker.click(), "dw-primary"),
        );
    }

    private async open() {
        const file = this.picker.files?.[0];
        this.picker.value = "";
        if (!file || this.busy) return;
        this.busy = true;
        this.show("phone.start.opening", "phone.start.body", undefined);
        try {
            await openForMeasuring(this.app, file);
            this.close();
            this.onOpened();
        } catch {
            this.askForDrawing("phone.start.failed");
        } finally {
            this.busy = false;
        }
    }

    private close() {
        this.backdrop.remove();
        this.sheet.remove();
        this.picker.remove();
    }
}
