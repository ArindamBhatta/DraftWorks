import { I18n, type I18nKeys } from "@draftworks/core";

export function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: Partial<HTMLElementTagNameMap[K]> = {},
    ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    Object.assign(element, props);
    element.append(...children);
    return element;
}

/** A square button with translated text. */
export function button(text: I18nKeys, onclick: () => void, className = ""): HTMLButtonElement {
    return el("button", {
        type: "button",
        className: `dw-btn ${className}`.trim(),
        textContent: I18n.translate(text),
        onclick: (e: MouseEvent) => {
            e.stopPropagation();
            onclick();
        },
    });
}

/** A small colour square, for a layer or a part. */
export function swatch(color: string): HTMLSpanElement {
    const square = el("span", { className: "dw-swatch" });
    square.style.background = color;
    return square;
}
