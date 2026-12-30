import {
    AutosaveService,
    DOCUMENT_FILE_EXTENSION,
    I18n,
    type IApplication,
    type IDocument,
    Logger,
    type ProgressReporter,
    PubSub,
    Transaction,
} from "@draftworks/core";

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

/**
 * AutoCAD's OPEN: each file becomes a drawing of its own, in the units and dimension styles
 * it was drawn with. Nothing is asked, and the drawing the user was in is not touched.
 */
export function openFiles(application: IApplication, files: File[] | FileList): void {
    // Copied: a FileList empties when its input goes away.
    const list = Array.from(files);
    if (list.length === 0) return;
    PubSub.default.pub(
        "showPermanent",
        async (progress) => {
            for (const file of list) {
                try {
                    await openFile(application, file, progress);
                } catch (error) {
                    Logger.warn(`could not open ${file.name}`, error);
                    PubSub.default.pub("showToast", "error.default:{0}", String(error));
                }
            }
        },
        "toast.excuting{0}",
        I18n.translate("command.doc.open"),
    );
}

async function openFile(application: IApplication, file: File, progress: ProgressReporter): Promise<void> {
    if (file.name.toLowerCase().endsWith(DOCUMENT_FILE_EXTENSION)) {
        const document = await application.loadDocument(JSON.parse(await file.text()));
        if (document) await putAwayOthers(application, document);
    } else {
        const document = await application.newDocument(file.name.replace(/\.[^.]+$/, ""));
        // Opening is not an edit: undo must not be able to empty the drawing.
        document.history.disabled = true;
        try {
            await application.dataExchange.import(document, [file], progress);
        } finally {
            document.history.disabled = false;
        }
        if (isEmpty(document)) {
            // The importer has said why. Back to the drawing the user was in.
            await document.close(true);
            return;
        }
        showLastView(application);
        PubSub.default.pub("documentDirty", document);
        await putAwayOthers(application, document);
    }
}

/**
 * Shows the drawing on screen where it was left, as AutoCAD does. Fitting it instead would
 * often show a speck: many drawings have something forgotten a long way from the rest.
 */
export function showLastView({ activeView }: IApplication): void {
    const lastView = activeView?.document.lastView;
    if (lastView) activeView.cameraController.show(lastView);
    else activeView?.cameraController.fitContent();
}

/**
 * AutoCAD's INSERT: adds files to the drawing on screen, which keeps its own units. With
 * nothing on screen to add them to, they are opened instead.
 */
export function importFiles(application: IApplication, files: File[] | FileList): void {
    const list = Array.from(files);
    if (list.length === 0) return;
    const document = application.activeView?.document;
    if (!document || isEmpty(document)) {
        openFiles(application, list);
        return;
    }
    PubSub.default.pub(
        "showPermanent",
        async (progress) => {
            await Transaction.executeAsync(document, "import model", async () => {
                await document.application.dataExchange.import(document, list, progress);
            });
            document.application.activeView?.cameraController.fitContent();
        },
        "toast.excuting{0}",
        I18n.translate("command.file.import"),
    );
}

const isEmpty = (document: IDocument) => document.modelManager.rootNode.size() === 0;

/**
 * Saves and closes every drawing but `keep`: the window shows one at a time, and the others
 * are in the drawings list. One that cannot be saved stays open, as this is its only copy.
 */
export async function putAwayOthers(application: IApplication, keep: IDocument): Promise<void> {
    for (const document of [...application.documents]) {
        if (document === keep) continue;
        const scheduler = AutosaveService.instance?.schedulerOf(document);
        await scheduler?.flush();
        if (scheduler?.hasPendingWork) continue;
        await document.close(true);
    }
}
