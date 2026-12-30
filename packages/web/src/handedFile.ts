import { DrawingReader } from "@draftworks/builder";
import type { IApplication } from "@draftworks/core";
import type { HostChannel } from "./civilSite";
import { wordsOfDrawing } from "./viewer/words";

/** What CivilSite calls, by script, to hand over a file that is only on the phone. */
export interface FileReceiver {
    /** The next piece of the file, in base64. */
    add(base64: string): void;
    /** That was all of it: open it under this name. */
    open(name: string): void;
}

/**
 * `mode=check`: there is no link, because the drawing must not leave the phone before it
 * is known to be the right one. CivilSite waits for `ready`, then gives the file in
 * pieces: one string of a whole 50 MB drawing is more than a cheap phone's WebView takes.
 */
export function fileReceiver(onFile: (file: File) => void): FileReceiver {
    let pieces: Uint8Array<ArrayBuffer>[] = [];
    return {
        add(base64) {
            pieces.push(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
        },
        open(name) {
            const file = new File(pieces, name);
            pieces = [];
            onFile(file);
        },
    };
}

/** Reads the file for its words only, and answers `words` and `opened`, or `failed`. */
export async function answerWithWords(app: IApplication, file: File, channel: HostChannel): Promise<void> {
    const send = (message: object) => channel.postMessage(JSON.stringify(message));
    try {
        const read = await new DrawingReader().read(file);
        if (!read.ok) throw new Error(read.reason);
        if (read.drawing.entities.length === 0) throw new Error("nothing could be read from the file");
        send(wordsOfDrawing(await app.newDocument(file.name), read.drawing));
        send({ type: "opened" });
    } catch (error) {
        send({ type: "failed", reason: error instanceof Error ? error.message : String(error) });
    }
}
