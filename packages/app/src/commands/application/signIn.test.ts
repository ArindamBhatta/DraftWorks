// Nobody may be let in without an account, and nobody may be locked out by a dead network.

import { type CloudUser, type ICloud, PubSub, setCloud } from "@draftworks/core";
import { afterEach, beforeEach, expect, test } from "@rstest/core";
import { requireSignIn } from "./signIn";

const ann: CloudUser = { id: "ann", name: "Ann" };
let dialog: HTMLElement | undefined;
const capture = (_title: string, content: HTMLElement) => {
    dialog = content;
    document.body.append(content);
};
beforeEach(() => PubSub.default.sub("showDialog", capture));
afterEach(() => {
    PubSub.default.pub("cloudUserChanged", ann); // closes it
    PubSub.default.remove("showDialog", capture);
    setCloud(undefined);
    dialog = undefined;
});

const useCloud = (isSignedOut: boolean, signIn: () => Promise<void> = async () => {}) =>
    setCloud({ isSignedOut: async () => isSignedOut, signIn } as unknown as ICloud);
const buttons = () => Array.from(dialog?.querySelectorAll("button") ?? []);
const isOpen = () => dialog?.isConnected === true;

test("someone signed in is not asked, until they sign out", async () => {
    useCloud(false);
    await requireSignIn();
    expect(isOpen()).toBe(false);
    PubSub.default.pub("cloudUserChanged", undefined);
    expect(isOpen()).toBe(true);
    PubSub.default.pub("cloudUserChanged", ann);
    expect(isOpen()).toBe(false);
});

test("working offline is offered only once signing in has failed", async () => {
    useCloud(true, async () => {
        throw new Error("network");
    });
    await requireSignIn();
    const [signIn, offline] = buttons();
    expect(offline.hidden).toBe(true);
    signIn.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(offline.hidden).toBe(false);
    offline.click();
    expect(isOpen()).toBe(false);
});
