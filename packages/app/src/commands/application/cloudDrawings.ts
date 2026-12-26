import {
    AutosaveService,
    type CloudDrawing,
    command,
    getCloud,
    I18n,
    type I18nKeys,
    type IApplication,
    type ICloud,
    type ICommand,
    Logger,
    PubSub,
} from "@draftworks/core";
import { button, div, p, span } from "@draftworks/element";
import style from "./cloudDrawings.module.css";

/** Signs in when nobody is, and otherwise lists the user's cloud drawings to open one. */
@command({
    key: "doc.cloud",
    icon: "icon-account",
    isApplicationCommand: true,
})
export class CloudDrawings implements ICommand {
    async execute(app: IApplication): Promise<void> {
        const cloud = getCloud();
        if (!cloud) return;

        if (!cloud.user) {
            try {
                // Signing in leaves the page, so anything still waiting to be saved goes first.
                await AutosaveService.instance?.flushAll();
                await cloud.signIn();
            } catch (error) {
                Logger.warn("could not sign in", error);
                PubSub.default.pub("showToast", "cloud.error.signIn");
            }
            return;
        }

        let drawings: CloudDrawing[];
        try {
            drawings = await cloud.list();
        } catch (error) {
            Logger.warn("could not list the cloud drawings", error);
            PubSub.default.pub("showToast", "cloud.error.list");
            return;
        }
        PubSub.default.pub("showDialog", "cloud.list.title", listContent(app, cloud, drawings), [
            { content: "common.close" },
        ]);
    }
}

/** Asks which copy to keep when this drawing was changed on another device. */
@command({
    key: "doc.cloudConflict",
    icon: "icon-account",
    isApplicationCommand: true,
})
export class ResolveCloudConflict implements ICommand {
    async execute(app: IApplication): Promise<void> {
        const cloud = getCloud();
        const document = app.activeView?.document;
        const scheduler = document && AutosaveService.instance?.schedulerOf(document);
        if (!cloud || !document || scheduler?.state !== "conflict") return;

        // In the content rather than the dialog's own row, where Enter would pick the
        // first one: either answer replaces a copy of the drawing.
        const content = div(
            { className: style.root },
            p({
                className: style.text,
                textContent: I18n.translate("cloud.conflict.text:{0}", document.name),
            }),
            div(
                { className: style.choices },
                choice("cloud.conflict.keepLocal", () => scheduler.retrySync(true)),
                choice("cloud.conflict.useCloud", () => openDrawing(app, cloud, document)),
            ),
        );
        PubSub.default.pub("showDialog", "cloud.conflict.title", content, [{ content: "common.cancel" }]);
    }
}

function choice(label: I18nKeys, onChosen: () => unknown): HTMLButtonElement {
    const element = button({
        className: style.button,
        textContent: I18n.translate(label),
        onclick: () => {
            closeDialog(element);
            onChosen();
        },
    });
    return element;
}

const closeDialog = (element: HTMLElement) => element.closest("dialog")?.remove();

function listContent(app: IApplication, cloud: ICloud, drawings: CloudDrawing[]): HTMLElement {
    const rows = drawings.map((drawing) => {
        const row = button(
            {
                className: style.row,
                onclick: async () => {
                    if (!(await mayReplaceLocal(drawing))) return;
                    closeDialog(row);
                    openDrawing(app, cloud, drawing);
                },
            },
            span({ className: style.name, textContent: drawing.name }),
            span({ className: style.date, textContent: new Date(drawing.updatedAt).toLocaleString() }),
        );
        return row;
    });

    return div(
        { className: style.root },
        div(
            { className: style.account },
            span({ textContent: I18n.translate("cloud.list.account:{0}", cloud.user?.name ?? "") }),
            choice("cloud.signOut", () =>
                cloud.signOut().catch((error) => Logger.warn("could not sign out", error)),
            ),
        ),
        rows.length > 0
            ? div({ className: style.list }, ...rows)
            : p({ className: style.text, textContent: I18n.translate("cloud.list.empty") }),
    );
}

async function mayReplaceLocal({ id, name }: CloudDrawing): Promise<boolean> {
    if (!(await AutosaveService.instance?.hasUnsentChanges(id))) return true;
    return window.confirm(I18n.translate("cloud.confirmReplace:{0}", name));
}

/** Opens the cloud's copy of a drawing in place of whatever this browser has of it. */
function openDrawing(app: IApplication, cloud: ICloud, { id, name }: { id: string; name: string }) {
    PubSub.default.pub(
        "showPermanent",
        async () => {
            try {
                const drawing = await cloud.fetch(id);
                // Checked before anything local is replaced by a drawing that cannot be opened.
                if ((drawing.data as Record<string, unknown>)["version"] !== __DOCUMENT_VERSION__) {
                    PubSub.default.pub("showToast", "cloud.error.version:{0}", name);
                    return;
                }
                await AutosaveService.instance?.adopt(id, name, drawing.data);
                await drawing.accept();
                await [...app.documents].find((document) => document.id === id)?.close(true);
                await app.loadDocument(drawing.data);
                app.activeView?.cameraController.fitContent();
            } catch (error) {
                Logger.warn(`could not open ${id} from the cloud`, error);
                PubSub.default.pub("showToast", "cloud.error.open:{0}", name);
            }
        },
        "toast.excuting{0}",
        I18n.translate("command.doc.open"),
    );
}
