import { promptDrawingSetupIfFirstRun } from "@draftworks/app";
import { AppBuilder } from "@draftworks/builder";
import { type IApplication, Logger } from "@draftworks/core";
import { civilSiteChannel, fetchDrawing, openForHost, openForMeasuring } from "./civilSite";
import { Loading } from "./loading";
import { parseStartupParams } from "./startupParams";
import { isPhoneScreen, PhoneStart } from "./viewer/phoneStart";
import { Viewer } from "./viewer/viewer";

//step1: creating an instance of Loading class
const loading = new Loading();

//step2: inserts it into the live page
document.body.appendChild(loading);

//
async function handleApplicationBuilt(app: IApplication) {
    document.body.removeChild(loading);

    const { plugins, fileUrl, host, mode } = parseStartupParams(window.location.search);
    const channel = civilSiteChannel(host);
    // mode=view / mode=pick: the phone viewer. With a host but no mode, the full
    // editor - and no send button: only pick mode sends anything back.
    const viewer = mode ? new Viewer(app, mode, channel) : undefined;
    for (const plugin of plugins) {
        Logger.info(`loading plugin from: ${plugin}`);
        await app.pluginManager.loadFromUrl(plugin);
    }
    // DraftWorks itself (no host) on a phone: people come to read and measure a
    // drawing, so it opens in the phone viewer - from the link if there is one, else
    // the engineer is asked for a file. The editor stays for anyone who says no.
    if (!host && isPhoneScreen()) {
        const openViewer = () => new Viewer(app, "view", undefined).refresh();
        if (fileUrl) {
            try {
                await openForMeasuring(app, await fetchDrawing(fileUrl));
                openViewer();
                return;
            } catch (error) {
                Logger.error(error);
            }
        }
        new PhoneStart(app, openViewer);
        return;
    }
    if (fileUrl) {
        Logger.info(`loading file from: ${fileUrl}`);
        if (channel) await openForHost(app, fileUrl, channel);
        else await app.loadFileFromUrl(fileUrl);
        viewer?.refresh();
        // Opening someone's drawing is not the moment to ask how a new one should be
        // set up - its units and dimension style came with the file.
        return;
    }

    // AppBuilder has already opened a blank drawing, so the editor is behind these
    // dialogs rather than a spinner. Deliberately not awaited by build(): the loading
    // overlay has to come down first, or it would sit on top of the dialogs.
    // The phone viewer only reads drawings; there is nothing for it to set up.
    if (!viewer) await promptDrawingSetupIfFirstRun();
}

try {
    const app = await new AppBuilder()
        .useIndexedDB() // document + recent-file storage
        .useWasmOcc() // OCC geometry kernel, compiled to wasm
        .useThree() // three.js renderer behind the 2D views
        .useUI() // ribbon and main window, mounted on #app
        .build();

    await handleApplicationBuilt(app);
} catch (error) {
    Logger.error(error);
    alert(error instanceof Error ? error.message : String(error));
}
