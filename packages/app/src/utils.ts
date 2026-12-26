import { I18n, type IApplication, PubSub, Transaction } from "@draftworks/core";
import { promptImportUnit } from "./commands/importUnitPrompt";

/**
 * The file name a url points at, from its path only. A signed storage link such as
 * `.../p1/d7.dwg?token=abc` must still give `d7.dwg`, or the importer cannot tell
 * the file type from the extension. undefined when the path has no file name.
 */
export function fileNameFromUrl(url: string): string | undefined {
    const path = new URL(url, globalThis.location?.href).pathname;
    const name = decodeURIComponent(path.substring(path.lastIndexOf("/") + 1));
    return name.includes(".") ? name : undefined;
}

export async function importFiles(application: IApplication, files: File[] | FileList) {
    const document = application.activeView?.document ?? (await application.newDocument("Untitled"));
    PubSub.default.pub(
        "showPermanent",
        async (progress) => {
            await Transaction.executeAsync(document, "import model", async () => {
                await document.application.dataExchange.import(document, files, progress, promptImportUnit);
            });
            document.application.activeView?.cameraController.fitContent();
        },
        "toast.excuting{0}",
        I18n.translate("command.file.import"),
    );
}
