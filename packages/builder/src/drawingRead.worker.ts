// Part of the DraftWorks Project, under the AGPL-3.0 License.
// See LICENSE file in the project root for full license information.

import { type DrawingReadResult, readDrawingBytes } from "./drawingRead";

/**
 * The worker's global scope, as much of it as is used. Declared here rather than through
 * the "webworker" lib, whose globals clash with the DOM lib the rest of the repository
 * is checked against.
 */
interface WorkerScope {
    onmessage: ((event: MessageEvent<{ id: number; file: File }>) => void) | null;
    postMessage(message: { id: number; result: DrawingReadResult }): void;
}
const scope = self as unknown as WorkerScope;

/**
 * Reads drawings off the main thread - see DrawingReader. One message per file: the File
 * itself comes in (posting a File shares it, it does not copy the bytes), the parsed
 * drawing or the reason it failed goes back.
 */
scope.onmessage = async (event) => {
    const { id, file } = event.data;
    try {
        const result = await readDrawingBytes(new Uint8Array(await file.arrayBuffer()));
        scope.postMessage({ id, result });
    } catch (error) {
        scope.postMessage({ id, result: { ok: false, reason: "error", message: String(error) } });
    }
};
