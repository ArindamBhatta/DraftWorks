export interface StartupParams {
    readonly plugins: string[];
    readonly fileUrl: string | undefined;
    /** The app that opened DraftWorks inside its own WebView, e.g. "civilsite". */
    readonly host: string | undefined;
}

export function parseStartupParams(search: string): StartupParams {
    const params = new URLSearchParams(search);
    return {
        plugins: params.getAll("plugin").filter((x) => x.trim().length > 0),
        fileUrl: params.get("url") ?? params.get("model") ?? undefined,
        host: params.get("host") ?? undefined,
    };
}
