import {
    AutosaveService,
    type CloudUser,
    getCloud,
    I18n,
    type I18nKeys,
    type ICloud,
    Logger,
    PubSub,
} from "@draftworks/core";
import { button, div, p } from "@draftworks/element";
import style from "./cloudDrawings.module.css";

/** The one sign-in dialog on screen, if any. */
let shown: HTMLElement | undefined;

/**
 * Asks for the user's Google account before anything else, as AutoCAD does: a drawing that is
 * only in this browser is lost with it. Asks again whenever they are signed out.
 */
export async function requireSignIn(): Promise<void> {
    const cloud = getCloud();
    if (!cloud) return;
    PubSub.default.sub("cloudUserChanged", (user: CloudUser | undefined) => {
        if (!user) showSignIn(cloud);
    });
    if (await cloud.isSignedOut()) showSignIn(cloud);
}

/**
 * The sign-in dialog. It cannot be dismissed, except to work offline - and that is only on
 * offer when signing in is not possible, because then it would lock the user out.
 */
export function showSignIn(cloud: ICloud): void {
    if (shown?.isConnected) return;

    const error = p({ className: style.error, hidden: true });
    const offline = button({
        className: style.button,
        textContent: I18n.translate("cloud.signIn.offline"),
        hidden: true,
        onclick: () => close(),
    });
    const signIn = button({
        className: style.primary,
        textContent: I18n.translate("cloud.signIn.google"),
        onclick: async () => {
            signIn.disabled = true;
            error.hidden = true;
            try {
                // Signing in leaves the page, so anything still waiting to be saved goes first.
                await AutosaveService.instance?.flushAll();
                await cloud.signIn();
            } catch (reason) {
                Logger.warn("could not sign in", reason);
                allowOffline("cloud.error.signIn");
            } finally {
                signIn.disabled = false;
            }
        },
    });
    const content = div(
        { className: style.root },
        p({ className: style.text, textContent: I18n.translate("cloud.signIn.text") }),
        error,
        div({ className: style.choices }, signIn, offline),
    );

    const allowOffline = (reason: I18nKeys) => {
        error.textContent = I18n.translate(reason);
        error.hidden = false;
        offline.hidden = false;
    };
    const onUser = (user: CloudUser | undefined) => {
        if (user) close();
    };
    const onOffline = () => allowOffline("cloud.signIn.noConnection");
    const close = () => {
        PubSub.default.remove("cloudUserChanged", onUser);
        window.removeEventListener("offline", onOffline);
        (content.closest("dialog") ?? content).remove();
        shown = undefined;
    };

    if (navigator.onLine === false) onOffline();
    window.addEventListener("offline", onOffline);
    PubSub.default.sub("cloudUserChanged", onUser);
    shown = content;
    PubSub.default.pub("showDialog", "cloud.signIn.title", content, []);
}
