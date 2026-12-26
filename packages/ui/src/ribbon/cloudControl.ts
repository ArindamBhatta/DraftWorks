import { type CloudUser, drawingCountText, getCloud, I18n, Logger, PubSub } from "@draftworks/core";
import { img, span, svg } from "@draftworks/element";
import style from "./cloudControl.module.css";

/**
 * Who is signed in to the cloud and how many drawings they have there, beside the Autosave readout. Clicking it signs in, or
 * opens the list of the user's cloud drawings - see the doc.cloud command.
 */
export class CloudControl extends HTMLElement {
    private readonly state = span({ className: style.state });
    private readonly icon = svg({ className: style.icon, icon: "icon-account" });
    private readonly picture = img({ className: style.picture, alt: "" });

    constructor() {
        super();
        this.className = style.control;
        this.append(
            this.icon,
            this.picture,
            span({ className: style.title, textContent: I18n.translate("cloud.control.title") }),
            this.state,
        );
        // Google turns some requests away when they say which site they come from.
        this.picture.referrerPolicy = "no-referrer";
        this.picture.onerror = () => this.showPicture(undefined);
        this.onclick = () => PubSub.default.pub("executeCommand", "doc.cloud");
    }

    connectedCallback() {
        PubSub.default.sub("cloudUserChanged", this.render);
        PubSub.default.sub("cloudDrawingAdded", this.showCount);
        this.hidden = getCloud() === undefined;
        this.render(getCloud()?.user);
    }

    disconnectedCallback() {
        PubSub.default.remove("cloudUserChanged", this.render);
        PubSub.default.remove("cloudDrawingAdded", this.showCount);
    }

    /** The user's picture, or the plain icon when there is none or it will not load. */
    private showPicture(url: string | undefined) {
        this.icon.style.display = url ? "none" : "";
        this.picture.hidden = !url;
        if (url) this.picture.src = url;
        else this.picture.removeAttribute("src");
    }

    private readonly render = (user: CloudUser | undefined) => {
        this.showPicture(user?.picture);
        if (user) {
            this.state.textContent = user.name;
            this.title = I18n.translate("cloud.control.open:{0}", user.name);
            void this.showCount();
        } else {
            this.state.textContent = I18n.translate("cloud.control.signIn");
            this.title = I18n.translate("cloud.control.explain");
        }
    };

    /** Puts the number of drawings where the name was. Without a connection the name stays. */
    private readonly showCount = async () => {
        const cloud = getCloud();
        const user = cloud?.user;
        if (!cloud || !user) return;
        try {
            const { length } = await cloud.list();
            // They may have signed out while the list was on its way.
            if (cloud.user === user) this.state.textContent = drawingCountText(length);
        } catch (error) {
            Logger.warn("could not count the cloud drawings", error);
        }
    };
}

customElements.define("chili-cloud-control", CloudControl);
