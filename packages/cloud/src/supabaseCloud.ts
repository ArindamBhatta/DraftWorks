import {
    type CloudDrawing,
    type CloudUser,
    Constants,
    type FetchedDrawing,
    type IAutosaveRemote,
    type ICloud,
    type IStorage,
    Logger,
    PubSub,
    RemoteRefusedError,
    type Serialized,
} from "@draftworks/core";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { packDrawing, unpackDrawing } from "./gzip";

export interface CloudConfig {
    url: string;
    /** The publishable key. Public by design: row level security decides what it can reach. */
    key: string;
}

/** See supabase/draftworks.sql, which creates both. */
const TABLE = "draftworks_drawings";
const BUCKET = "draftworks-drawings";

/** The bucket's own limit. Checked here too, to say why instead of failing over and over. */
const MAX_BYTES = 50 * 1024 * 1024;

/** Postgres' unique_violation: another device created the row first. */
const DUPLICATE = "23505";

/** Not Supabase's default name, which another app on the same address could be using. */
const SESSION_KEY = "draftworks-cloud-session";

/** Which cloud revision of a drawing this browser holds, and in whose account. */
interface KnownRevision {
    account: string;
    /** Undefined until the first upload is known to have worked. */
    revision?: string;
    /**
     * The revision an upload was switching to. If the reply was lost, the cloud may hold
     * it already, and finding it there is this browser's own work and not a conflict.
     */
    pending?: string;
}

/**
 * The user's drawings in Supabase: a private file per drawing, and a table row naming the
 * current one.
 *
 * The row is what makes an upload safe. A new file goes up under a new revision first, and
 * then the row is switched to it only if it still names the revision this browser last saw.
 * Until that switch the old file is untouched, so an upload that dies halfway costs nothing
 * and one that lost a race with another device changes nothing.
 */
export class SupabaseCloud implements ICloud, IAutosaveRemote {
    #user: CloudUser | undefined;
    #justSignedIn = false;
    #started: Promise<void> | undefined;
    #client: Promise<SupabaseClient> | undefined;

    constructor(
        private readonly config: CloudConfig,
        private readonly storage: IStorage,
        /** Overrides loading the real client. For tests. */
        private readonly createClient?: () => Promise<SupabaseClient>,
    ) {}

    get user(): CloudUser | undefined {
        return this.#user;
    }

    get justSignedIn(): boolean {
        return this.#justSignedIn;
    }

    get account(): string | undefined {
        return this.#user?.id;
    }

    get available(): boolean {
        return this.#user !== undefined;
    }

    /**
     * Picks up a session from last time, or the one Google just sent the user back with.
     * Loads nothing when there is neither, so people who never sign in never pay for it.
     */
    start(): Promise<void> {
        this.#started ??= this.restore();
        return this.#started;
    }

    async isSignedOut(): Promise<boolean> {
        // A failure is reported by whoever called start. The stored session is what counts:
        // Supabase deletes it when it is no longer good, and keeps it when it cannot tell.
        await this.start().catch(() => {});
        return this.#user === undefined && localStorage.getItem(SESSION_KEY) === null;
    }

    private async restore(): Promise<void> {
        this.#justSignedIn = new URLSearchParams(window.location.search).has("code");
        if (!this.#justSignedIn && localStorage.getItem(SESSION_KEY) === null) return;
        await this.client();
    }

    async signIn(): Promise<void> {
        const client = await this.client();
        const { origin, pathname } = window.location;
        const { error } = await client.auth.signInWithOAuth({
            provider: "google",
            options: { redirectTo: `${origin}${pathname}` },
        });
        if (error) throw error;
    }

    async signOut(): Promise<void> {
        const client = await this.client();
        // This browser only: CivilSite shares the account and should stay signed in.
        const { error } = await client.auth.signOut({ scope: "local" });
        if (error) throw error;
    }

    async list(): Promise<CloudDrawing[]> {
        const client = await this.client();
        const { data, error } = await client
            .from(TABLE)
            .select("id, name, updated_at, size_bytes")
            .order("updated_at", { ascending: false });
        if (error) throw error;
        return data.map((row) => ({
            id: row.id,
            name: row.name,
            updatedAt: Date.parse(row.updated_at),
            sizeBytes: row.size_bytes,
        }));
    }

    async fetch(id: string): Promise<FetchedDrawing> {
        const account = this.requireAccount();
        const client = await this.client();
        const row = await client.from(TABLE).select("revision, path").eq("id", id).single();
        if (row.error) throw row.error;
        const file = await client.storage.from(BUCKET).download(row.data.path);
        if (file.error) throw file.error;

        const revision: string = row.data.revision;
        return {
            data: await unpackDrawing(file.data),
            accept: () => this.remember(id, { account, revision }),
        };
    }

    async push(id: string, data: Serialized, overwrite = false): Promise<void> {
        const account = this.requireAccount();
        const known = await this.known(id);
        if (known && known.account !== account) throw new RemoteRefusedError("otherAccount");

        const client = await this.client();
        const current = await client.from(TABLE).select("revision, path").eq("id", id).maybeSingle();
        if (current.error) throw current.error;
        // Asked before uploading, so a drawing left in conflict does not send its whole
        // file up again on every save.
        const cloudRevision = current.data?.revision;
        const isOurs = cloudRevision === known?.revision || cloudRevision === known?.pending;
        if (current.data && !overwrite && !isOurs) {
            throw new RemoteRefusedError("conflict");
        }

        const file = await packDrawing(data);
        if (file.size > MAX_BYTES) throw new RemoteRefusedError("tooLarge");

        const revision = crypto.randomUUID();
        const path = `${account}/${id}/${revision}.json.gz`;
        const bucket = client.storage.from(BUCKET);
        const upload = await bucket.upload(path, file, { contentType: "application/gzip" });
        if (upload.error) throw upload.error;

        await this.remember(id, { account, revision: known?.revision, pending: revision });
        const row = { name: String(data["name"] ?? ""), revision, path, size_bytes: file.size };
        const switched = current.data
            ? await client
                  .from(TABLE)
                  .update(row)
                  .eq("id", id)
                  .eq("revision", current.data.revision)
                  .select("id")
            : await client
                  .from(TABLE)
                  .insert({ id, ...row })
                  .select("id");

        if (switched.error?.code === DUPLICATE || switched.data?.length === 0) {
            await this.removeFile(client, path);
            throw new RemoteRefusedError("conflict");
        }
        // The new file stays: with the reply lost, the row may well name it by now.
        if (switched.error) throw switched.error;

        await this.remember(id, { account, revision });
        if (current.data) await this.removeFile(client, current.data.path);
        else PubSub.default.pub("cloudDrawingAdded");
    }

    /** A file left behind takes up space but is never read, so failing to remove it is not an error. */
    private async removeFile(client: SupabaseClient, path: string): Promise<void> {
        const { error } = await client.storage.from(BUCKET).remove([path]);
        if (error) Logger.warn(`could not remove ${path} from the cloud`, error);
    }

    private requireAccount(): string {
        if (!this.#user) throw new Error("not signed in");
        return this.#user.id;
    }

    private known(id: string): Promise<KnownRevision | undefined> {
        return this.storage.get(Constants.DBName, Constants.CloudRevisionTable, id);
    }

    private async remember(id: string, known: KnownRevision): Promise<void> {
        await this.storage.put(Constants.DBName, Constants.CloudRevisionTable, id, known);
    }

    private client(): Promise<SupabaseClient> {
        this.#client ??= this.connect().catch((error) => {
            // Not kept, or one failed load would leave sign-in broken until a reload.
            this.#client = undefined;
            throw error;
        });
        return this.#client;
    }

    private async connect(): Promise<SupabaseClient> {
        const client = await (this.createClient ?? (() => this.load()))();
        client.auth.onAuthStateChange((_event, session) => {
            // Supabase holds its session lock while this runs, so anything that calls it
            // back from here would wait for itself.
            setTimeout(() => this.setUser(session?.user), 0);
        });
        const { error } = await client.auth.getSession();
        if (error) Logger.warn("could not restore the cloud session", error);
        return client;
    }

    private async load(): Promise<SupabaseClient> {
        const { createClient } = await import("@supabase/supabase-js");
        return createClient(this.config.url, this.config.key, {
            auth: { flowType: "pkce", storageKey: SESSION_KEY },
        });
    }

    private setUser(user: User | undefined) {
        // Fires on every token refresh as well, which changes nothing here.
        if (user?.id === this.#user?.id) return;
        const profile = user?.user_metadata;
        this.#user = user && {
            id: user.id,
            name: profile?.["full_name"] ?? profile?.["name"] ?? user.email ?? "",
            picture: profile?.["avatar_url"] ?? profile?.["picture"],
        };
        PubSub.default.pub("cloudUserChanged", this.#user);
    }
}
