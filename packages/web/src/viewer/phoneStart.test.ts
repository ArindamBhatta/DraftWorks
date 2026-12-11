import { I18n, type IApplication } from "@draftworks/core";
import { afterEach, expect, test } from "@rstest/core";
import { isPhoneScreen, PhoneStart } from "./phoneStart";

const screen = (innerWidth: number, innerHeight: number, coarse: boolean) =>
    ({ innerWidth, innerHeight, matchMedia: () => ({ matches: coarse }) }) as unknown as Window;

afterEach(() => document.body.replaceChildren());

test("a phone is a small screen with a finger, either way up", () => {
    expect(isPhoneScreen(screen(360, 760, true))).toBe(true);
    expect(isPhoneScreen(screen(760, 360, true))).toBe(true);
    // "Desktop site" gives the page a wide viewport: the full editor.
    expect(isPhoneScreen(screen(980, 1900, true))).toBe(false);
    // A laptop window made narrow is still a laptop.
    expect(isPhoneScreen(screen(360, 760, false))).toBe(false);
    expect(isPhoneScreen(screen(800, 1280, true))).toBe(false);
});

// An app whose importer adds `adds` nodes to the new drawing.
function fakeApp(adds: number) {
    let nodes = 0;
    const doc = { modelManager: { rootNode: { size: () => nodes } } };
    return {
        newDocument: async () => {
            nodes = 0;
            return doc;
        },
        dataExchange: {
            import: async () => {
                nodes += adds;
            },
        },
        activeView: { cameraController: { fitContent() {} } },
    } as unknown as IApplication;
}

const buttons = () => [...document.querySelectorAll<HTMLButtonElement>(".dw-sheet button")];
const title = () => document.querySelector(".dw-sheet .dw-title")?.textContent;

async function pickFile(adds: number) {
    let opened = 0;
    new PhoneStart(fakeApp(adds), () => opened++).ask();
    const picker = document.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(picker, "files", { value: [new File(["0"], "slab.dxf")], configurable: true });
    picker.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));
    return () => opened;
}

test("first it asks for a drawing; saying no suggests Desktop site", () => {
    new PhoneStart(fakeApp(1), () => {}).ask();
    expect(title()).toBe(I18n.translate("phone.start.title"));
    buttons()[0].click(); // No
    expect(title()).toBe(I18n.translate("phone.desktop.title"));
    buttons()[0].click(); // Close: the viewer behind the sheet stays
    expect(document.querySelector(".dw-sheet")).toBeNull();
    expect(document.querySelector(".dw-backdrop")).toBeNull();
    // The viewer's "Open" button still has a file picker to use.
    expect(document.querySelector("input[type=file]")).not.toBeNull();
});

test("a drawing can be opened again after the sheet was closed", async () => {
    let opened = 0;
    const start = new PhoneStart(fakeApp(3), () => opened++);
    start.ask();
    buttons()[0].click(); // No
    buttons()[0].click(); // Close
    let clicked = 0;
    document.querySelector<HTMLInputElement>("input[type=file]")!.click = () => clicked++;
    start.pickFile();
    expect(clicked).toBe(1);
});

test("a drawing that opens closes the sheet and starts the viewer", async () => {
    const opened = await pickFile(3);
    expect(opened()).toBe(1);
    expect(document.querySelector(".dw-sheet")).toBeNull();
});

test("a file nothing can be read from keeps the sheet up and says so", async () => {
    const opened = await pickFile(0);
    expect(opened()).toBe(0);
    expect(title()).toBe(I18n.translate("phone.start.title"));
    expect(document.querySelector(".dw-sheet .dw-error")).not.toBeNull();
});
