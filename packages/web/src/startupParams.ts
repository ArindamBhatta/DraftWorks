/**
 * How CivilSite wants the drawing shown:
 * - `view` - the phone viewer (Project → Drawings).
 * - `pick` - the phone viewer plus the pour area tool (Pour).
 * - `bbs` - as `pick`, and the drawing's words go along too (Bar bending schedule).
 * - `check` - no viewer and no link: the app hands over a file from the phone, and gets its
 *   words back, before it accepts the drawing (Upload drawing).
 * - undefined - the full editor.
 */
export type HostMode = "view" | "pick" | "bbs" | "check";

const MODES: readonly string[] = ["view", "pick", "bbs", "check"] satisfies HostMode[];

export interface StartupParams {
    readonly plugins: string[];
    readonly fileUrl: string | undefined;
    /** The app that opened DraftWorks inside its own WebView, e.g. "civilsite". */
    readonly host: string | undefined;
    /** Only read when a host opened us: the laptop link has no viewer. */
    readonly mode: HostMode | undefined;
    /**
     * `scale=ask`: the engineer says the drawing's scale before picking an area. Without it
     * each part is checked against written dimensions, which is all an older CivilSite reads.
     */
    readonly askScale: boolean;
}

export function parseStartupParams(search: string): StartupParams {
    const params = new URLSearchParams(search);
    const host = params.get("host") ?? undefined;
    const mode = params.get("mode");
    return {
        plugins: params.getAll("plugin").filter((x) => x.trim().length > 0),
        fileUrl: params.get("url") ?? params.get("model") ?? undefined,
        host,
        mode: host === "civilsite" && mode && MODES.includes(mode) ? (mode as HostMode) : undefined,
        askScale: host === "civilsite" && params.get("scale") === "ask",
    };
}
