/**
 * How CivilSite wants the drawing shown:
 * - `view` - the phone viewer (Project → Drawings).
 * - `pick` - the phone viewer plus the pour area tool (Pour).
 * - undefined - the full editor.
 */
export type HostMode = "view" | "pick";

export interface StartupParams {
    readonly plugins: string[];
    readonly fileUrl: string | undefined;
    /** The app that opened DraftWorks inside its own WebView, e.g. "civilsite". */
    readonly host: string | undefined;
    /** Only read when a host opened us: the laptop link has no viewer. */
    readonly mode: HostMode | undefined;
}

export function parseStartupParams(search: string): StartupParams {
    const params = new URLSearchParams(search);
    const host = params.get("host") ?? undefined;
    const mode = params.get("mode");
    return {
        plugins: params.getAll("plugin").filter((x) => x.trim().length > 0),
        fileUrl: params.get("url") ?? params.get("model") ?? undefined,
        host,
        mode: host === "civilsite" && (mode === "view" || mode === "pick") ? mode : undefined,
    };
}
