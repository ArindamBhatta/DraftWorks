import type { Serialized } from "../serialize";

/** Why a push that reached the cloud was still not accepted. Retrying alone cannot fix any of them. */
export type RemoteRefusal =
    /** The cloud copy was changed by another device since this browser last saw it. */
    | "conflict"
    /** The drawing is bigger than the cloud accepts. */
    | "tooLarge"
    /** This browser's copy was last uploaded by a different account. */
    | "otherAccount";

export class RemoteRefusedError extends Error {
    constructor(readonly reason: RemoteRefusal) {
        super(`the cloud refused the drawing: ${reason}`);
    }
}

/**
 * The optional server half of autosave.
 *
 * With none registered, IndexedDB is the whole story and autosave settles on `saved` after
 * the local write. With one registered, every local save is also marked as owed to it in
 * the sync queue, and the mark is only taken off once a push succeeds - so a closed tab, a
 * dead network or a signed-out user delays an upload but never loses it.
 *
 * packages/cloud implements this; the scheduler, the store and the indicator know nothing
 * about what is behind it.
 */
export interface IAutosaveRemote {
    /** False while nothing can be pushed because nobody is signed in. Left out means it can. */
    readonly available?: boolean;
    /** Who pushes go to. Queued drawings are only sent to the account they were queued under. */
    readonly account?: string;
    /**
     * Push one drawing upstream. Reject to mean "not delivered": with a RemoteRefusedError
     * when trying again would not help, with anything else to be retried.
     *
     * `overwrite` replaces the cloud copy even if another device has changed it.
     */
    push(id: string, data: Serialized, overwrite?: boolean): Promise<void>;
}

let remote: IAutosaveRemote | undefined;

export function setAutosaveRemote(value: IAutosaveRemote | undefined) {
    remote = value;
}

export function getAutosaveRemote(): IAutosaveRemote | undefined {
    return remote;
}
