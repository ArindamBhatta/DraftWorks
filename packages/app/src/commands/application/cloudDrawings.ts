import {
    AutosaveService,
    type CloudDrawing,
    type CloudUser,
    command,
    drawingCountText,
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
        showDrawings(app, cloud, drawings);
    }
}

/**
 * Shows the user's cloud drawings at start-up, when that is what they are likely to want:
 * they have just signed in, or they would otherwise be looking at a blank drawing. Anyone
 * else is back in their last drawing and gets to the list from the ribbon.
 */
export async function offerCloudDrawings(app: IApplication): Promise<void> {
    const cloud = getCloud();
    if (!cloud) return;
    // Never settles for someone who is not signed in: signing in reloads the page.
    if (!cloud.user) await userSignedIn();

    let drawings: CloudDrawing[];
    try {
        drawings = await cloud.list();
    } catch (error) {
        Logger.warn("could not list the cloud drawings", error);
        // Only someone who just signed in is waiting for something to happen.
        if (cloud.justSignedIn) PubSub.default.pub("showToast", "cloud.error.list");
        return;
    }

    // The network can be slow enough for the user to have started drawing.
    if (app.executingCommand) return;
    const isBlank = !app.activeView?.document.modelManager.rootNode.size();
    if (cloud.justSignedIn || (isBlank && drawings.length > 0)) showDrawings(app, cloud, drawings);
}

function userSignedIn(): Promise<void> {
    return new Promise((resolve) => {
        const onChanged = (user: CloudUser | undefined) => {
            if (!user) return;
            PubSub.default.remove("cloudUserChanged", onChanged);
            resolve();
        };
        PubSub.default.sub("cloudUserChanged", onChanged);
    });
}

function showDrawings(app: IApplication, cloud: ICloud, drawings: CloudDrawing[]) {
    PubSub.default.pub("showDialog", "cloud.list.title", listContent(app, cloud, drawings), [
        { content: "common.close" },
    ]);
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
    const results = div({ className: style.results }, ...listResults(app, cloud, drawings));
    // Drawings made before signing in are uploaded right after it, with this already open.
    const refresh = async () => {
        if (!results.isConnected) {
            PubSub.default.remove("cloudDrawingAdded", refresh);
            return;
        }
        try {
            results.replaceChildren(...listResults(app, cloud, await cloud.list()));
        } catch (error) {
            Logger.warn("could not refresh the cloud drawings", error);
        }
    };
    PubSub.default.sub("cloudDrawingAdded", refresh);

    return div(
        { className: style.root },
        div(
            { className: style.account },
            span({ textContent: I18n.translate("cloud.list.account:{0}", cloud.user?.name ?? "") }),
            choice("cloud.signOut", () =>
                cloud.signOut().catch((error) => Logger.warn("could not sign out", error)),
            ),
        ),
        results,
    );
}

/** How many drawings there are, and a row to open each. */
function listResults(app: IApplication, cloud: ICloud, drawings: CloudDrawing[]): HTMLElement[] {
    if (drawings.length === 0) {
        return [p({ className: style.text, textContent: I18n.translate("cloud.list.empty") })];
    }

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

    return [
        p({ className: style.count, textContent: drawingCountText(drawings.length) }),
        div({ className: style.list }, ...rows),
    ];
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
