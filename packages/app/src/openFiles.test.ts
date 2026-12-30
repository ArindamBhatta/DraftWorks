// Opening a file must never touch, or lose, the drawing the user was in.

import { AutosaveService, type IApplication, type IDocument, PubSub } from "@draftworks/core";
import { afterEach, beforeEach, expect, test } from "@rstest/core";
import { importFiles, openFiles } from "./utils";

let running: Promise<void> | undefined;
const run = (action: (progress: () => void) => Promise<void>) => {
    running = action(() => {});
};
beforeEach(() => PubSub.default.sub("showPermanent", run));
afterEach(() => PubSub.default.remove("showPermanent", run));

/** An app with one drawing of `size` objects; importing adds `imported` of them. */
function start(size: number, imported = 3) {
    const documents = new Set<IDocument>();
    const undoable: boolean[] = [];
    const add = (name: string, objects: number) => {
        const document = {
            name,
            objects,
            history: { disabled: false },
            modelManager: { rootNode: { size: () => document.objects } },
            close: async () => void documents.delete(document),
        } as any;
        document.application = app;
        documents.add(document);
        (app as any).activeView = { document, cameraController: { fitContent() {} } };
        return document;
    };
    const app = {
        documents,
        newDocument: async (name: string) => add(name, 0),
        dataExchange: {
            import: async (document: any) => {
                undoable.push(!document.history.disabled);
                document.objects += imported;
            },
        },
    } as unknown as IApplication;
    add("Mine", size);
    return { app, undoable, names: () => [...documents].map((x: any) => `${x.name}:${x.objects}`) };
}
const file = new File(["x"], "GA. plan.DWG");

test("a file opens as its own drawing, named after it, and undo cannot empty it", async () => {
    const { app, names, undoable } = start(5);
    openFiles(app, [file]);
    await running;
    expect(names()).toEqual(["GA. plan:3"]);
    expect(undoable).toEqual([false]);
    expect(app.activeView?.document.history.disabled).toBe(false);
});

test("a file that cannot be read leaves the user in their drawing", async () => {
    const { app, names } = start(5, 0);
    openFiles(app, [file]);
    await running;
    expect(names()).toEqual(["Mine:5"]);
});

test("importing adds to a drawing, and opens the file when there is none", async () => {
    const drawn = start(5);
    importFiles(drawn.app, [file]);
    await running;
    expect(drawn.names()).toEqual(["Mine:8"]);

    const blank = start(0);
    importFiles(blank.app, [file]);
    await running;
    expect(blank.names()).toEqual(["GA. plan:3"]);
});

test("a drawing that could not be saved is not closed", async () => {
    const { app, names } = start(5);
    const service = new AutosaveService();
    service.start();
    service.schedulerOf = () => ({ flush: async () => {}, hasPendingWork: true }) as any;
    openFiles(app, [file]);
    await running;
    service.stop();
    expect(names()).toEqual(["Mine:5", "GA. plan:3"]);
});
