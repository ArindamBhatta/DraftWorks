import { type BaseUnit, I18n, PubSub } from "@draftworks/core";
import { div, option, p, select, span } from "@draftworks/element";
import style from "./setupDialog.module.css";
import { INSERTION_UNITS } from "./unitSetupCommand";

const labelOf = (unit: BaseUnit) => INSERTION_UNITS.find((x) => x.unit === unit)?.label ?? unit;

/**
 * Asks what an imported file was drawn in, when the file does not say or probably has it
 * wrong - see unitIsUnclear. Undefined if the user cancels, which leaves the file out.
 */
export function promptImportUnit(
    fileName: string,
    stated: BaseUnit | undefined,
): Promise<BaseUnit | undefined> {
    return new Promise((resolve) => {
        const control = select(
            { className: style.select },
            ...INSERTION_UNITS.map((x) => option({ value: x.unit, textContent: x.label })),
        );
        control.value = "mm";

        const reason = stated
            ? I18n.translate("import.unit.unlikely:{0}{1}", fileName, labelOf(stated))
            : I18n.translate("import.unit.missing:{0}", fileName);
        const content = div(
            { className: style.prompt },
            p({ className: style.promptText, textContent: reason }),
            div(
                { className: style.field },
                span({ className: style.fieldLabel, textContent: I18n.translate("import.unit.question") }),
                control,
            ),
        );
        PubSub.default.pub("showDialog", "import.unit.title", content, [
            { content: "common.confirm", onclick: () => resolve(control.value as BaseUnit) },
            { content: "common.cancel", onclick: () => resolve(undefined) },
        ]);
    });
}
