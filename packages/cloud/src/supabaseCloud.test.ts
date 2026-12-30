// The promise worth testing here is that an upload never loses a drawing: not the one
// another device just saved, and not the old one when the new one fails halfway.

import { Constants, type IStorage, RemoteRefusedError, type Serialized } from "@draftworks/core";
import { beforeEach, expect, test } from "@rstest/core";
import { packDrawing, unpackDrawing } from "./gzip";
import { SupabaseCloud } from "./supabaseCloud";

const drawing = (text: string) => ({ id: "d1", name: "Plan ৩", text }) as unknown as Serialized;

/** The table and the bucket, as one Supabase project that several browsers share. */
class FakeProject {
    readonly rows = new Map<string, any>();
    readonly files = new Map<string, Blob>();
    /** Runs just before the row is switched: the moment another device can get in. */
    beforeSwitch: () => void = () => {};
    failUpload = false;
    /** Does the switch, then loses the reply. */
    loseReply = false;

    client(userId: string) {
        const { rows, files } = this;
        const key = (id: string) => `${userId}/${id}`;
        const write = (apply: () => any) => {
            this.beforeSwitch();
            const result = apply();
            return this.loseReply ? { data: null, error: new Error("network") } : result;
        };
        const read = (id: string) => ({ data: rows.get(key(id)) ?? null, error: null });
        return {
            auth: {
                onAuthStateChange: (listener: (event: string, session: any) => void) =>
                    listener("SIGNED_IN", { user: { id: userId, email: `${userId}@x`, user_metadata: {} } }),
                getSession: async () => ({ error: null }),
            },
            from: () => ({
                select: () => ({
                    eq: (_: string, id: string) => ({
                        maybeSingle: async () => read(id),
                        single: async () => read(id),
                    }),
                }),
                insert: (row: any) => ({
                    select: async () =>
                        write(() => {
                            if (rows.has(key(row.id))) return { data: null, error: { code: "23505" } };
                            rows.set(key(row.id), row);
                            return { data: [row], error: null };
                        }),
                }),
                update: (row: any) => ({
                    eq: (_: string, id: string) => ({
                        eq: (_: string, revision: string) => ({
                            select: async () =>
                                write(() => {
                                    if (rows.get(key(id))?.revision !== revision)
                                        return { data: [], error: null };
                                    rows.set(key(id), { id, ...row });
                                    return { data: [row], error: null };
                                }),
                        }),
                    }),
                }),
            }),
            storage: {
                from: () => ({
                    upload: async (path: string, file: Blob) => {
                        if (this.failUpload) return { error: new Error("network") };
                        files.set(path, file);
                        return { error: null };
                    },
                    download: async (path: string) => ({ data: files.get(path), error: null }),
                    remove: async (paths: string[]) => {
                        for (const path of paths) files.delete(path);
                        return { error: null };
                    },
                }),
            },
        } as any;
    }
}

let project: FakeProject;
beforeEach(() => {
    project = new FakeProject();
    localStorage.setItem("draftworks-cloud-session", "{}");
});

function browserStorage(): IStorage {
    const data = new Map<string, any>();
    return {
        get: async (_: string, table: string, id: string) => data.get(`${table}/${id}`),
        put: async (_: string, table: string, id: string, value: any) => !!data.set(`${table}/${id}`, value),
    } as unknown as IStorage;
}

async function signedIn(user = "ann", storage = browserStorage()) {
    const cloud = new SupabaseCloud({ url: "", key: "" }, storage, async () => project.client(user));
    await cloud.start();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(cloud.account).toBe(user);
    return cloud;
}

const textInCloud = async (cloud: SupabaseCloud) => ((await cloud.fetch("d1")).data as any).text;
const refusal = (promise: Promise<unknown>) =>
    promise.then(
        () => "accepted",
        (error) => (error instanceof RemoteRefusedError ? error.reason : "failed"),
    );

test("a drawing survives being packed and unpacked, and shrinks", async () => {
    const data = drawing("line ".repeat(5000));
    const file = await packDrawing(data);
    expect(file.size).toBeLessThan(2000);
    expect(await unpackDrawing(file)).toEqual(data);
});

test("nothing is loaded for someone who never signed in", async () => {
    localStorage.clear();
    const cloud = new SupabaseCloud({ url: "", key: "" }, browserStorage(), () => expect.unreachable());
    await cloud.start();
    expect(cloud.available).toBe(false);
});

test("each upload replaces the last one and leaves a single file", async () => {
    const cloud = await signedIn();
    await cloud.push("d1", drawing("one"));
    await cloud.push("d1", drawing("two"));
    expect(await textInCloud(cloud)).toBe("two");
    expect([...project.files.keys()]).toHaveLength(1);
    expect([...project.files.keys()][0]).toMatch(/^ann\/d1\//);
});

test("another device's changes are not overwritten unless the user says so", async () => {
    const laptop = await signedIn();
    const desktop = await signedIn();
    await laptop.push("d1", drawing("laptop"));

    expect(await refusal(desktop.push("d1", drawing("desktop")))).toBe("conflict");
    expect(await textInCloud(laptop)).toBe("laptop");

    await desktop.push("d1", drawing("desktop"), true);
    expect(await textInCloud(laptop)).toBe("desktop");
    expect(await refusal(laptop.push("d1", drawing("laptop 2")))).toBe("conflict");
});

test("opening the cloud copy lets this browser upload on top of it, but only once accepted", async () => {
    const laptop = await signedIn();
    const desktop = await signedIn();
    await laptop.push("d1", drawing("laptop"));

    const fetched = await desktop.fetch("d1");
    expect(await refusal(desktop.push("d1", drawing("desktop")))).toBe("conflict");
    await fetched.accept();
    expect(await refusal(desktop.push("d1", drawing("desktop")))).toBe("accepted");
});

test("a device that gets in during the upload wins, and nothing is left behind", async () => {
    const cloud = await signedIn();
    await cloud.push("d1", drawing("one"));
    project.beforeSwitch = () => {
        project.files.set("ann/d1/other", new Blob());
        project.rows.set("ann/d1", { id: "d1", revision: "other", path: "ann/d1/other" });
    };

    expect(await refusal(cloud.push("d1", drawing("two")))).toBe("conflict");
    expect(project.rows.get("ann/d1").revision).toBe("other");
    expect(project.files.has("ann/d1/other")).toBe(true);
    expect([...project.files.keys()]).toHaveLength(2);
});

test("a failed upload leaves the old copy in place", async () => {
    const cloud = await signedIn();
    await cloud.push("d1", drawing("one"));
    project.failUpload = true;
    expect(await refusal(cloud.push("d1", drawing("two")))).toBe("failed");
    expect(await textInCloud(cloud)).toBe("one");
});

test("a lost reply neither loses the file nor looks like another device", async () => {
    const cloud = await signedIn();
    await cloud.push("d1", drawing("one"));
    project.loseReply = true;
    expect(await refusal(cloud.push("d1", drawing("two")))).toBe("failed");
    expect(await textInCloud(cloud)).toBe("two");

    project.loseReply = false;
    expect(await refusal(cloud.push("d1", drawing("three")))).toBe("accepted");
    expect(await textInCloud(cloud)).toBe("three");
});

test("on a shared computer, one person's drawing does not go to another's cloud", async () => {
    const storage = browserStorage();
    await (await signedIn("ann", storage)).push("d1", drawing("ann's"));
    const ben = await signedIn("ben", storage);
    expect(await refusal(ben.push("d1", drawing("ann's")))).toBe("otherAccount");
    expect(project.rows.has("ben/d1")).toBe(false);
    expect(await storage.get(Constants.DBName, Constants.CloudRevisionTable, "d1")).toMatchObject({
        account: "ann",
    });
});

test("only someone with no session is asked to sign in", async () => {
    // Offline, a session cannot be checked. Supabase keeps it, and so must we.
    const offline = async () => {
        throw new Error("network");
    };
    const cloud = () => new SupabaseCloud({ url: "", key: "" }, browserStorage(), offline);
    expect(await cloud().isSignedOut()).toBe(false);
    localStorage.clear();
    expect(await cloud().isSignedOut()).toBe(true);
});
