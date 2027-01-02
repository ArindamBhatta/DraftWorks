import { offerCloudDrawings, requireSignIn } from "@draftworks/app";
import { AppBuilder } from "@draftworks/builder";
import { type IApplication, Logger } from "@draftworks/core";
import { civilSiteChannel, fetchDrawing, openForHost, openForMeasuring } from "./civilSite";
import { answerWithWords, type FileReceiver, fileReceiver } from "./handedFile";
import { Loading } from "./loading";
import { parseStartupParams } from "./startupParams";
import { isPhoneScreen, PhoneStart } from "./viewer/phoneStart";
import { Viewer } from "./viewer/viewer";
import { wordsMessage } from "./viewer/words";

//step1: creating an instance of Loading class
const loading = new Loading();

//step2: inserts it into the live page
document.body.appendChild(loading);

//
async function handleApplicationBuilt(app: IApplication) {
    document.body.removeChild(loading);

    const { plugins, fileUrl, host, mode, askScale } = parseStartupParams(window.location.search);
    const channel = civilSiteChannel(host);
    // mode=view / mode=pick / mode=bbs: the phone viewer. With a host but no mode, the full
    // editor - and no send button: only pick and bbs mode send anything back. In mode=view
    // the Open chip can pick another drawing from the phone; CivilSite hears about it as it
    // does about the one it gave.
    const send = (message: object) => channel?.postMessage(JSON.stringify(message));
    if (mode === "check") {
        if (!channel) return;
        (globalThis as { CivilSiteFile?: FileReceiver }).CivilSiteFile = fileReceiver(
            (file) => void answerWithWords(app, file, channel),
        );
        send({ type: "ready" });
        return;
    }
    const words = mode === "bbs" ? () => wordsMessage(app.activeView?.document) : undefined;
    const hostStart = mode
        ? new PhoneStart(
              app,
              () => {
                  if (words) send(words());
                  send({ type: "opened" });
                  viewer?.refresh();
              },
              (error) =>
                  send({ type: "failed", reason: error instanceof Error ? error.message : String(error) }),
          )
        : undefined;
    // No Open chip where an area is picked: it belongs to the drawing CivilSite opened, and
    // an area from another file would be saved under the wrong drawing.
    const open = mode === "view" ? () => hostStart?.pickFile() : undefined;
    const viewer = mode ? new Viewer(app, mode, channel, open, { civilSite: true, askScale }) : undefined;
    for (const plugin of plugins) {
        Logger.info(`loading plugin from: ${plugin}`);
        await app.pluginManager.loadFromUrl(plugin);
    }
    // DraftWorks itself (no host) on a phone: people come to read and measure a
    // drawing, so a phone only ever gets the viewer - pan and the measuring tools,
    // never the editor's drawing tools. The drawing comes from the link if there is
    // one, else the engineer is asked for a file. Desktop site gives a wide viewport,
    // which is not a phone screen, so that is the way to the full editor.
    if (!host && isPhoneScreen()) {
        const viewer = new Viewer(app, "view", undefined, () => start.pickFile());
        const start = new PhoneStart(app, () => viewer.refresh());
        if (fileUrl) {
            try {
                await openForMeasuring(app, await fetchDrawing(fileUrl));
                viewer.refresh();
                return;
            } catch (error) {
                Logger.error(error);
            }
        }
        start.ask();
        return;
    }
    if (fileUrl) {
        Logger.info(`loading file from: ${fileUrl}`);
        if (channel) await openForHost(app, fileUrl, channel, words);
        else await app.loadFileFromUrl(fileUrl);
        viewer?.refresh();
        // Opening someone's drawing is not the moment to ask how a new one should be
        // set up - its units and dimension style came with the file.
        return;
    }

    // AutoCAD's order: sign in, then the start list. AppBuilder has already opened a drawing,
    // so the editor is behind these dialogs rather than a spinner. The phone viewer only
    // reads drawings; there is nothing for it to keep.
    if (viewer) return;
    await requireSignIn();
    // Not awaited: it waits for the cloud, and forever if nobody is signed in.
    offerCloudDrawings(app).catch((error) => Logger.warn("could not offer the cloud drawings", error));
}

try {
    const builder = new AppBuilder().useIndexedDB(); // document + recent-file storage
    // Not in the phone viewer or inside CivilSite: people read other people's drawings
    // there, and those must not end up in their own cloud.
    if (!parseStartupParams(window.location.search).host && !isPhoneScreen()) {
        builder.useCloud(__CLOUD_CONFIG__); // sign-in and cloud copies of drawings
    }
    const app = await builder
        .useWasmOcc() // OCC geometry kernel, compiled to wasm
        .useThree() // three.js renderer behind the 2D views
        .useUI() // ribbon and main window, mounted on #app
        .build();

    await handleApplicationBuilt(app);
} catch (error) {
    Logger.error(error);
    alert(error instanceof Error ? error.message : String(error));
}
