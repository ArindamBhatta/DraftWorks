import { I18n, type I18nKeys } from "@draftworks/core";
import { button, el } from "./dom";

/** One chip at the bottom of the phone viewer. */
export interface Chip {
    label: I18nKeys;
    onTap: () => void;
    /** Drawn in the primary colour: what this screen is for (Area, in pick mode). */
    primary?: boolean;
}

/**
 * The phone viewer's four chips, along the bottom where a thumb reaches: Measure, View,
 * Area, Open. A tap opens that group's sheet, or for Open picks a file straight away.
 */
export class ChipBar {
    readonly element: HTMLElement;

    constructor(chips: readonly Chip[]) {
        this.element = el(
            "div",
            { className: "dw-bar dw-chips" },
            ...chips.map((chip) =>
                button(chip.label, chip.onTap, chip.primary ? "dw-chip dw-primary" : "dw-chip"),
            ),
        );
        document.body.append(this.element);
    }

    setHidden(hidden: boolean) {
        this.element.style.display = hidden ? "none" : "";
    }
}

/** One tool in a sheet: a big row with its name and what it does. */
export interface SheetTool {
    label: I18nKeys;
    hint: I18nKeys;
    run: () => void;
}

/**
 * The sheet a chip opens: its tools as big rows over a dimmed plan. Tapping a tool closes
 * the sheet and starts it; tapping the dimmed plan just closes it.
 */
export class ToolSheet {
    private readonly backdrop = el("div", { className: "dw-backdrop" });
    private readonly sheet = el("div", { className: "dw-sheet dw-tools" });

    constructor() {
        this.backdrop.onclick = () => this.close();
    }

    get isOpen() {
        return this.sheet.isConnected;
    }

    open(title: I18nKeys, tools: readonly SheetTool[]) {
        this.sheet.replaceChildren(
            el("div", { className: "dw-title", textContent: I18n.translate(title) }),
            ...tools.map((tool) =>
                el(
                    "button",
                    {
                        type: "button",
                        className: "dw-tool",
                        onclick: (e: MouseEvent) => {
                            e.stopPropagation();
                            this.close();
                            tool.run();
                        },
                    },
                    el("span", { className: "dw-tool-name", textContent: I18n.translate(tool.label) }),
                    el("span", { className: "dw-tool-hint", textContent: I18n.translate(tool.hint) }),
                ),
            ),
        );
        if (!this.isOpen) document.body.append(this.backdrop, this.sheet);
    }

    close() {
        this.backdrop.remove();
        this.sheet.remove();
    }
}
