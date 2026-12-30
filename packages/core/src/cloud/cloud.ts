import { I18n } from "../i18n";
import type { Serialized } from "../serialize";

export interface CloudUser {
    readonly id: string;
    /** What to call them in the ribbon: their name, or their email when they gave none. */
    readonly name: string;
    /** Their Google picture, if they have one. */
    readonly picture?: string;
}

/** One drawing in the cloud, as the list shows it. */
export interface CloudDrawing {
    readonly id: string;
    readonly name: string;
    /** Epoch millis of the last upload, by the server's clock. */
    readonly updatedAt: number;
    readonly sizeBytes: number;
}

export interface FetchedDrawing {
    readonly data: Serialized;
    /**
     * Records this as the revision this browser holds. Called once the drawing has actually
     * replaced the local copy: sooner, and a cancelled open would let the old local copy
     * overwrite the cloud's.
     */
    accept(): Promise<void>;
}

/**
 * The signed-in half of the app: who the user is and the drawings they keep in the cloud.
 * Uploading is not here - autosave does that on its own, through IAutosaveRemote.
 */
export interface ICloud {
    readonly user: CloudUser | undefined;
    /** Whether this page was opened by Google sending the user back from signing in. */
    readonly justSignedIn: boolean;
    /**
     * Whether there is nobody to work as until someone signs in. Waits for the session from
     * last time to be checked; one that cannot be checked without a connection still counts
     * as signed in, so losing the network never locks anybody out of their drawings.
     */
    isSignedOut(): Promise<boolean>;
    /** Leaves the page for Google's; the app starts again, signed in, on the way back. */
    signIn(): Promise<void>;
    signOut(): Promise<void>;
    /** The user's drawings, newest first. */
    list(): Promise<CloudDrawing[]>;
    fetch(id: string): Promise<FetchedDrawing>;
}

/** "3 drawings", as the ribbon and the list both say it. */
export function drawingCountText(count: number): string {
    return count === 1 ? I18n.translate("cloud.count.one") : I18n.translate("cloud.count.many:{0}", count);
}

let cloud: ICloud | undefined;

export function setCloud(value: ICloud | undefined) {
    cloud = value;
}

/** Undefined where the app runs without a cloud - the phone viewer and inside CivilSite. */
export function getCloud(): ICloud | undefined {
    return cloud;
}
