// Part of the DraftWorks Project, under the AGPL-3.0 License.
// See LICENSE file in the project root for full license information.

import { Logger } from "@draftworks/core";
import { type DrawingReadResult, readDrawingBytes } from "./drawingRead";

interface Pending {
    resolve: (result: DrawingReadResult | undefined) => void;
}

/**
 * Reads drawing files in a Web Worker, so the main thread stays free while a DWG is
 * decoded and the DXF text is parsed - on a large drawing that is the better part of a
 * second, and on a phone a frozen page that long gets flagged as unresponsive.
 *
 * The worker is the fast path, never the only one: where there is no Worker, or it fails
 * to start or dies mid-file, the same readDrawingBytes runs right here and the import
 * carries on as it always did. A user never sees a failure that only the worker had.
 *
 * The worker is shut down as soon as it has nothing to do. Once it has read a DWG it
 * holds LibreDWG's module and heap, tens of megabytes a phone would rather have back, and
 * opening drawings is occasional enough that starting a fresh one next time costs little.
 */
export class DrawingReader {
    private worker: Worker | undefined;
    private readonly pending = new Map<number, Pending>();
    private nextId = 0;

    async read(file: File): Promise<DrawingReadResult> {
        const fromWorker = await this.readInWorker(file);
        if (fromWorker) return fromWorker;
        return readDrawingBytes(new Uint8Array(await file.arrayBuffer()));
    }

    /** The worker's result, or undefined if the worker could not be used for any reason. */
    private readInWorker(file: File): Promise<DrawingReadResult | undefined> {
        const worker = this.startWorker();
        if (!worker) return Promise.resolve(undefined);

        const id = this.nextId++;
        return new Promise((resolve) => {
            this.pending.set(id, { resolve });
            worker.postMessage({ id, file });
        });
    }

    private startWorker(): Worker | undefined {
        if (this.worker) return this.worker;
        if (typeof Worker === "undefined") return undefined;

        try {
            const worker = new Worker(new URL("./drawingRead.worker.ts", import.meta.url), {
                type: "module",
                name: "drawing-reader",
            });
            worker.onmessage = (event: MessageEvent<{ id: number; result: DrawingReadResult }>) => {
                const job = this.pending.get(event.data.id);
                this.pending.delete(event.data.id);
                job?.resolve(event.data.result);
                if (this.pending.size === 0) this.stopWorker();
            };
            // A worker that failed to load or crashed: hand every waiting file back to the
            // main thread rather than losing it.
            worker.onerror = (event) => {
                event.preventDefault();
                Logger.warn(`drawing reader worker failed, reading on the main thread: ${event.message}`);
                this.failAll();
            };
            worker.onmessageerror = () => this.failAll();
            this.worker = worker;
            return worker;
        } catch (error) {
            Logger.warn(`drawing reader worker unavailable, reading on the main thread: ${error}`);
            return undefined;
        }
    }

    private failAll() {
        const waiting = [...this.pending.values()];
        this.pending.clear();
        this.stopWorker();
        for (const job of waiting) job.resolve(undefined);
    }

    private stopWorker() {
        this.worker?.terminate();
        this.worker = undefined;
    }
}
