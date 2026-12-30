// The list has to appear without being asked for after signing in, and stay out of the way
// of someone who is back in the drawing they left.

import { type CloudDrawing, type IApplication, type ICloud, PubSub, setCloud } from "@draftworks/core";
import { afterEach, beforeEach, expect, test } from "@rstest/core";
import { offerCloudDrawings } from "./cloudDrawings";

const drawing = (id: string): CloudDrawing => ({ id, name: `Plan ${id}`, updatedAt: 0, sizeBytes: 1 });
const ann = { id: "ann", name: "Ann" };

let dialogs: HTMLElement[] = [];
const capture = (_title: string, content: HTMLElement) => {
    dialogs.push(content);
    document.body.append(content);
};
beforeEach(() => PubSub.default.sub("showDialog", capture));
afterEach(() => {
    PubSub.default.remove("showDialog", capture);
    for (const dialog of dialogs) dialog.remove();
    dialogs = [];
    setCloud(undefined);
});

function start(options: {
    justSignedIn?: boolean;
    objects?: number;
    drawings: CloudDrawing[];
    busy?: boolean;
    unreachable?: boolean;
}) {
    const cloud = {
        user: ann as ICloud["user"],
        justSignedIn: options.justSignedIn ?? false,
        list: async () => {
            if (options.unreachable) throw new Error("network");
            return options.drawings;
        },
    };
    setCloud(cloud as unknown as ICloud);
    const app = {
        storage: { page: async () => [{ id: "9", name: "Plan on device", date: 1 }] },
        executingCommand: options.busy ? {} : undefined,
        activeView: { document: { modelManager: { rootNode: { size: () => options.objects ?? 0 } } } },
    } as unknown as IApplication;
    return { cloud, app };
}

const rowsIn = (dialog: HTMLElement) =>
    Array.from(dialog.querySelectorAll("button"), (row) => row.textContent ?? "").filter((text) =>
        text.startsWith("Plan"),
    );

test("signing in shows the drawings, even over a reopened one", async () => {
    await offerCloudDrawings(start({ justSignedIn: true, objects: 5, drawings: [drawing("1")] }).app);
    expect(dialogs).toHaveLength(1);
    expect(rowsIn(dialogs[0])).toHaveLength(1);
});

test("without a connection, the drawings on this device are listed", async () => {
    await offerCloudDrawings(start({ unreachable: true, drawings: [] }).app);
    expect(rowsIn(dialogs[0])).toHaveLength(1);
    expect(rowsIn(dialogs[0])[0]).toContain("Plan on device");
});

test("a signed-in user is offered their drawings only instead of a blank one", async () => {
    await offerCloudDrawings(start({ objects: 5, drawings: [drawing("1")] }).app);
    expect(dialogs).toHaveLength(0);
    await offerCloudDrawings(start({ drawings: [drawing("1"), drawing("2")] }).app);
    expect(dialogs).toHaveLength(1);
});

test("someone who already started a command is not interrupted", async () => {
    await offerCloudDrawings(start({ justSignedIn: true, busy: true, drawings: [drawing("1")] }).app);
    expect(dialogs).toHaveLength(0);
});

test("it waits for a session that is restored after start-up", async () => {
    const { app, cloud } = start({ drawings: [drawing("1")] });
    cloud.user = undefined;
    const offered = offerCloudDrawings(app);
    expect(dialogs).toHaveLength(0);
    cloud.user = ann;
    PubSub.default.pub("cloudUserChanged", ann);
    await offered;
    expect(dialogs).toHaveLength(1);
});

test("a drawing uploaded while the list is open appears in it", async () => {
    const options = { justSignedIn: true, drawings: [] as CloudDrawing[] };
    await offerCloudDrawings(start(options).app);
    expect(rowsIn(dialogs[0])).toHaveLength(0);
    options.drawings = [drawing("1")];
    PubSub.default.pub("cloudDrawingAdded");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(rowsIn(dialogs[0])).toHaveLength(1);
});
