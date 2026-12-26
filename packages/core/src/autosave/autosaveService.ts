import type { IApplication } from "../application";
import type { IDocument } from "../document";
import { type IStorage, Logger, PubSub } from "../foundation";
import type { Serialized } from "../serialize";
import type { IService } from "../service";
import { getAutosaveRemote, type IAutosaveRemote, RemoteRefusedError } from "./autosaveRemote";
import { AutosaveScheduler, type AutosaveSchedulerOptions } from "./autosaveScheduler";
import { AutosaveStore } from "./autosaveStore";

/**
 * Wires the document's dirty signal to one scheduler per open drawing.
 *
 * The service owns no save logic of its own - it subscribes to `documentDirty` (raised
 * by History, the same event that grows the undo stack) and forwards it. Everything
 * about *when* and *how* a save happens lives in AutosaveScheduler.
 */
export class AutosaveService implements IService {
    /**
     * The running instance, so the save indicator can find a drawing's scheduler without
     * the UI package having to reach into the app package to get one. Matches how
     * `Config.instance` and `getCurrentApplication()` are already reached.
     */
    static #instance?: AutosaveService;
    static get instance(): AutosaveService | undefined {
        return AutosaveService.#instance;
    }

    private readonly schedulers = new Map<IDocument, AutosaveScheduler>();
    private storage?: IStorage;
    private syncing = false;

    constructor(private readonly options: AutosaveSchedulerOptions = {}) {}

    register(app: IApplication): void {
        this.storage = app.storage;
        Logger.info(`${AutosaveService.name} registed`);
    }

    start(): void {
        AutosaveService.#instance = this;
        PubSub.default.sub("documentDirty", this.onDocumentDirty);
        PubSub.default.sub("documentClosed", this.onDocumentClosed);
        PubSub.default.sub("cloudUserChanged", this.onOnline);
        globalThis.addEventListener?.("online", this.onOnline);
        // `pagehide` rather than `beforeunload`: it is the one that fires on mobile and
        // on bfcache eviction, where `beforeunload` is skipped outright.
        globalThis.addEventListener?.("pagehide", this.onPageHide);
        Logger.info(`${AutosaveService.name} started`);
    }

    stop(): void {
        PubSub.default.remove("documentDirty", this.onDocumentDirty);
        PubSub.default.remove("documentClosed", this.onDocumentClosed);
        PubSub.default.remove("cloudUserChanged", this.onOnline);
        globalThis.removeEventListener?.("online", this.onOnline);
        globalThis.removeEventListener?.("pagehide", this.onPageHide);
        this.schedulers.forEach((scheduler) => {
            scheduler.dispose();
        });
        this.schedulers.clear();
        if (AutosaveService.#instance === this) AutosaveService.#instance = undefined;
        Logger.info(`${AutosaveService.name} stoped`);
    }

    /**
     * This drawing's scheduler, created on first ask.
     *
     * Lazy because there is no `documentCreated` event to hang eager creation off, and
     * because a drawing nobody has edited and nobody is displaying does not need one.
     * A scheduler that exists but has never been notified sits in `idle`.
     */
    schedulerOf(document: IDocument): AutosaveScheduler | undefined {
        if (!this.storage) return undefined;

        let scheduler = this.schedulers.get(document);
        if (!scheduler) {
            // A store each: it remembers the last drawing it wrote, so a shared one would
            // hand one drawing's content to another's backup slot and upload.
            scheduler = new AutosaveScheduler(document, new AutosaveStore(this.storage), this.options);
            this.schedulers.set(document, scheduler);
        }
        return scheduler;
    }

    /** Save every drawing with outstanding changes and wait for all of them. */
    async flushAll(): Promise<void> {
        await Promise.all(Array.from(this.schedulers.values(), (scheduler) => scheduler.flush()));
    }

    /**
     * Whether any open drawing still owes the store a write. This is the only honest
     * basis for a "you may lose work" prompt on unload - with autosave running, an open
     * drawing is not by itself a reason to warn anybody.
     */
    hasPendingWork(): boolean {
        return Array.from(this.schedulers.values()).some((scheduler) => scheduler.hasPendingWork);
    }

    private readonly onDocumentDirty = (document: IDocument) => {
        this.schedulerOf(document)?.notify();
    };

    private readonly onDocumentClosed = (document: IDocument) => {
        // `Document.close` has already offered an explicit save by this point, so a
        // pending autosave here would only rewrite what the user just decided about.
        this.schedulers.get(document)?.dispose();
        this.schedulers.delete(document);
        // An upload its scheduler was holding back is still owed.
        this.onOnline();
    };

    private readonly onOnline = () => {
        void this.syncQueued().catch((error) => {
            Logger.warn("autosave failed to resync", error);
        });
    };

    /**
     * Uploads every drawing still owed to the cloud. Open ones go through their scheduler,
     * so the indicator follows along; the rest are sent straight from the local store, or a
     * drawing closed before its upload would wait until somebody opened it again.
     */
    private async syncQueued(): Promise<void> {
        const remote = getAutosaveRemote();
        const { storage } = this;
        if (!storage || !remote || remote.available === false || this.syncing) return;

        this.syncing = true;
        try {
            for (const id of await new AutosaveStore(storage).queued(remote.account)) {
                const open = this.openScheduler(id);
                if (open) await open.retrySync();
                else await this.syncClosed(id, new AutosaveStore(storage), remote);
            }
        } finally {
            this.syncing = false;
        }
    }

    private async syncClosed(id: string, store: AutosaveStore, remote: IAutosaveRemote): Promise<void> {
        const data = await store.readSaved(id);
        try {
            if (data !== undefined) await remote.push(id, data);
        } catch (error) {
            // A refused drawing stays queued: opening it is what lets the user settle it.
            if (!(error instanceof RemoteRefusedError)) throw error;
            Logger.warn(`the cloud refused ${id}: ${error.reason}`);
            return;
        }
        await store.dequeueSync(id);
    }

    /** Whether this browser holds changes to `id` that are not in the cloud yet. */
    async hasUnsentChanges(id: string): Promise<boolean> {
        if (this.openScheduler(id)?.hasPendingWork) return true;
        if (!this.storage) return false;
        return new AutosaveStore(this.storage).isQueued(id, getAutosaveRemote()?.account);
    }

    private openScheduler(id: string): AutosaveScheduler | undefined {
        for (const [document, scheduler] of this.schedulers) if (document.id === id) return scheduler;
        return undefined;
    }

    /**
     * Makes a drawing fetched from the cloud this browser's own copy. What was here before
     * moves to the backup slot, as with any save. If the drawing is open, its autosave
     * stops here so it cannot write the old content back; the caller then reopens it.
     */
    async adopt(id: string, name: string, data: Serialized): Promise<void> {
        if (!this.storage) return;
        this.openScheduler(id)?.dispose();
        const store = new AutosaveStore(this.storage);
        await store.save(id, data);
        await store.touchRecent(id, name, Date.now());
        await store.dequeueSync(id);
    }

    private readonly onPageHide = () => {
        // Unload gives us no time to await anything, so this is best-effort: it starts
        // the writes that were still sitting in a debounce window. The version-safe
        // ordering in AutosaveStore is what covers the ones that do not finish.
        void this.flushAll();
    };
}
