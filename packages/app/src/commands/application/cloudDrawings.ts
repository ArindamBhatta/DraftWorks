import {
    AutosaveService,
    type CloudDrawing,
    type CloudUser,
    Constants,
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
    type RecentDocument,
} from "@draftworks/core";
import { button, div, p, span } from "@draftworks/element";
import { putAwayOthers } from "../../utils";
import style from "./cloudDrawings.module.css";
import { showSignIn } from "./signIn";

/** Signs in when nobody is, and otherwise lists the user's drawings to open one. */
@command({
    key: "doc.cloud",
    icon: "icon-account",
    isApplicationCommand: true,
})
export class CloudDrawings implements ICommand {
    async execute(app: IApplication): Promise<void> {
        const cloud = getCloud();
        if (!cloud) return;

        // Without a connection there is no signing in, but there are drawings on this device.
        if (!cloud.user && navigator.onLine !== false) showSignIn(cloud);
        else showDrawings(app, cloud, await listDrawings(app, cloud));
    }
}

/** The user's drawings, and whether they are only the ones on this device. */
interface DrawingList {
    drawings: CloudDrawing[];
    isLocal: boolean;
}

/** The cloud's list, or what is saved in this browser when the cloud cannot be reached. */
async function listDrawings(app: IApplication, cloud: ICloud): Promise<DrawingList> {
    if (cloud.user) {
        try {
            return { drawings: await cloud.list(), isLocal: false };
        } catch (error) {
            Logger.warn("could not list the cloud drawings", error);
        }
    }
    const recents: RecentDocument[] = await app.storage.page(Constants.DBName, Constants.RecentTable, 0);
    const drawings = recents
        .map(({ id, name, date }) => ({ id, name, updatedAt: date, sizeBytes: 0 }))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    return { drawings, isLocal: true };
}

/**
 * AutoCAD's Start tab: a new drawing, a file to open, or one of the user's own. Shown at
 * start-up when they have just signed in, or would otherwise be looking at a blank drawing.
 * Anyone else is back in their last drawing and gets to the list from the ribbon.
 */
export async function offerCloudDrawings(app: IApplication): Promise<void> {
    const cloud = getCloud();
    if (!cloud) return;
    // Never settles for someone who is not signed in: signing in reloads the page.
    if (!cloud.user) await userSignedIn();

    const list = await listDrawings(app, cloud);

    // The network can be slow enough for the user to have started drawing.
    if (app.executingCommand) return;
    const isBlank = !app.activeView?.document.modelManager.rootNode.size();
    if (cloud.justSignedIn || isBlank) showDrawings(app, cloud, list);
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

function showDrawings(app: IApplication, cloud: ICloud, list: DrawingList) {
    PubSub.default.pub("showDialog", "cloud.list.title", listContent(app, cloud, list), [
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

function listContent(app: IApplication, cloud: ICloud, list: DrawingList): HTMLElement {
    const results = div({ className: style.results }, ...listResults(app, cloud, list));
    // Drawings made before signing in are uploaded right after it, with this already open.
    const refresh = async () => {
        if (!results.isConnected) {
            PubSub.default.remove("cloudDrawingAdded", refresh);
            return;
        }
        try {
            const drawings = await cloud.list();
            results.replaceChildren(...listResults(app, cloud, { drawings, isLocal: false }));
        } catch (error) {
            Logger.warn("could not refresh the cloud drawings", error);
        }
    };
    PubSub.default.sub("cloudDrawingAdded", refresh);

    const { user } = cloud;
    const account =
        user &&
        div(
            { className: style.account },
            span({ textContent: I18n.translate("cloud.list.account:{0}", user.name) }),
            choice("cloud.signOut", () =>
                cloud.signOut().catch((error) => Logger.warn("could not sign out", error)),
            ),
        );
    return div(
        { className: style.root },
        ...(account ? [account] : []),
        div(
            { className: style.choices },
            choice("command.doc.new", () => PubSub.default.pub("executeCommand", "doc.new")),
            choice("cloud.list.openFile", () => PubSub.default.pub("executeCommand", "doc.open")),
        ),
        results,
    );
}

/** How many drawings there are, and a row to open each. */
function listResults(app: IApplication, cloud: ICloud, { drawings, isLocal }: DrawingList): HTMLElement[] {
    const note = isLocal
        ? [p({ className: style.text, textContent: I18n.translate("cloud.list.onDevice") })]
        : [];
    if (drawings.length === 0) {
        return [...note, p({ className: style.text, textContent: I18n.translate("cloud.list.empty") })];
    }

    const rows = drawings.map((drawing) => {
        const row = button(
            {
                className: style.row,
                onclick: async () => {
                    if (isLocal) {
                        closeDialog(row);
                        openLocalDrawing(app, drawing);
                        return;
                    }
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
        ...note,
        p({ className: style.count, textContent: drawingCountText(drawings.length) }),
        div({ className: style.list }, ...rows),
    ];
}

async function mayReplaceLocal({ id, name }: CloudDrawing): Promise<boolean> {
    if (!(await AutosaveService.instance?.hasUnsentChanges(id))) return true;
    return window.confirm(I18n.translate("cloud.confirmReplace:{0}", name));
}

/** Opens a drawing from this browser's own copy. */
function openLocalDrawing(app: IApplication, { id, name }: CloudDrawing) {
    if (app.activeView?.document.id === id) return;
    PubSub.default.pub(
        "showPermanent",
        async () => {
            try {
                const document = await app.openDocument(id);
                if (!document) throw new Error("not on this device");
                await putAwayOthers(app, document);
            } catch (error) {
                Logger.warn(`could not open ${id}`, error);
                PubSub.default.pub("showToast", "error.default:{0}", String(error));
            }
        },
        "toast.excuting{0}",
        I18n.translate("command.doc.open"),
    );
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
                const document = await app.loadDocument(drawing.data);
                if (document) await putAwayOthers(app, document);
            } catch (error) {
                Logger.warn(`could not open ${id} from the cloud`, error);
                PubSub.default.pub("showToast", "cloud.error.open:{0}", name);
            }
        },
        "toast.excuting{0}",
        I18n.translate("command.doc.open"),
    );
}
