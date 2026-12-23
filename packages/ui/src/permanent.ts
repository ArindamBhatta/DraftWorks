import { I18n, type I18nKeys, type ProgressReporter } from "@draftworks/core";
import { div, span } from "@draftworks/element";
import style from "./permanent.module.css";

export class Permanent {
    static async show(
        action: (progress: ProgressReporter) => Promise<void>,
        message: I18nKeys,
        ...args: any[]
    ) {
        // Hidden until the action first reports: most actions never do, and an empty bar
        // would promise progress that is not coming.
        const fill = div({ className: style.fill });
        const bar = div({ className: style.bar, style: { display: "none" } }, fill);
        const percent = span({ className: style.percent });
        const dialog = document.createElement("dialog");
        dialog.appendChild(
            div(
                { className: style.container },
                div({
                    className: style.loading,
                    style: {
                        animation: `${style.circle} infinite 0.75s linear`,
                    },
                }),
                span({
                    className: style.message,
                    textContent: I18n.translate(message, ...args),
                }),
                bar,
                percent,
            ),
        );
        // A modal dialog closes on Escape by default. Long actions now give the page time
        // to take input between their slices of work, and closing this mid-import would
        // hand the user a drawing that is still being written into.
        dialog.addEventListener("cancel", (event) => event.preventDefault());
        document.body.appendChild(dialog);
        dialog.showModal();

        const progress: ProgressReporter = (done, total) => {
            if (total <= 0) return;
            const fraction = Math.min(1, Math.max(0, done / total));
            bar.style.display = "";
            fill.style.width = `${(fraction * 100).toFixed(1)}%`;
            percent.textContent = `${Math.floor(fraction * 100)}%`;
        };

        action(progress).finally(() => dialog.remove());
    }
}
