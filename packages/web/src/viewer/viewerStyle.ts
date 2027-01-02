/**
 * The phone viewer's look. Put on the page as one <style>, so the web package needs no
 * CSS loader. Sharp corners everywhere. Everything is under `html.dw-viewer`, so the
 * full editor is never touched.
 */
export const viewerCss = `
html.dw-viewer chili-ribbon,
html.dw-viewer chili-command-line,
html.dw-viewer chili-command-history,
html.dw-viewer chili-statusbar,
html.dw-viewer chili-crosshair,
html.dw-viewer chili-flyout,
html.dw-viewer chili-dynamic-input,
html.dw-viewer chili-shortcut-panel,
html.dw-viewer chili-float-panel,
html.dw-viewer command-context,
html.dw-viewer chili-uiview [data-hud] {
    display: none !important;
}
html.dw-viewer chili-uiview {
    touch-action: none;
}
/* Background: true white (reads best in sunlight) or true black. */
html.dw-viewer[theme="light"] { --viewport-background-color: #ffffff; }
html.dw-viewer[theme="dark"] { --viewport-background-color: #000000; }
/* The chips' height: the drawing ends above them, and bars and the panel sit on them. */
html.dw-viewer { --dw-chips: calc(56px + env(safe-area-inset-bottom)); }
html.dw-viewer chili3d-main-window {
    top: env(safe-area-inset-top);
    height: auto;
    bottom: var(--dw-chips);
}
/* The editor colours every div and span by theme; these panels keep their own. */
.dw-bar :is(div, span), .dw-panel :is(div, span), .dw-tools :is(div, span) {
    color: inherit;
}

.dw-bar, .dw-panel {
    position: fixed;
    z-index: 1000;
    box-sizing: border-box;
    font: 15px system-ui, sans-serif;
    color: #fff;
    background: #1f2328;
    border: 1px solid #3a4048;
    border-radius: 0;
    user-select: none;
    -webkit-user-select: none;
}
.dw-viewer button {
    border-radius: 0;
}
.dw-btn {
    min-height: 44px;
    padding: 0 12px;
    border: 1px solid #3a4048;
    border-radius: 0;
    background: #2b3138;
    color: #fff;
    font: 600 14px system-ui, sans-serif;
    cursor: pointer;
}
.dw-btn:active { background: #3a4048; }
.dw-btn:disabled { opacity: 0.4; }
.dw-btn.dw-on { background: #1565c0; border-color: #1565c0; }
.dw-btn.dw-primary { background: #1565c0; border-color: #1565c0; }
.dw-btn.dw-danger { color: #ff8a80; }

/* Measure · View · Area, and Open if there is one, where a thumb reaches. */
.dw-chips {
    left: 0;
    right: 0;
    bottom: 0;
    height: var(--dw-chips);
    display: flex;
    padding-bottom: env(safe-area-inset-bottom);
}
.dw-chips .dw-chip { flex: 1 1 0; min-width: 0; padding: 0 2px; font-size: 15px; }

/* Brings the drawing back to the middle. At the top, clear of the bars and the thumb. */
.dw-btn.dw-centre {
    position: fixed;
    z-index: 1000;
    top: calc(8px + env(safe-area-inset-top));
    right: 8px;
    display: flex;
    align-items: center;
    gap: 8px;
}
.dw-centre-icon {
    width: 16px;
    height: 16px;
    box-sizing: border-box;
    border: 2px solid currentColor;
    background: linear-gradient(currentColor, currentColor) center / 4px 4px no-repeat;
}

.dw-bottom {
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 8px 8px calc(8px + env(safe-area-inset-bottom));
}
/* A result: over the chips, which stay usable. */
.dw-bottom.dw-above {
    bottom: var(--dw-chips);
    padding-bottom: 8px;
}
.dw-bottom .dw-text {
    flex: 1 1 100%;
    font: 600 17px system-ui, sans-serif;
}
.dw-bottom .dw-tip { flex: 1 1 100%; color: #b0b8c0; font-size: 14px; }
.dw-bottom .dw-btn { flex: 1 1 0; }
/* A question: its text always shows, and typing happens above the keyboard. */
.dw-bottom.dw-top {
    top: 0;
    bottom: auto;
    padding: calc(8px + env(safe-area-inset-top)) 8px 8px;
}
.dw-input {
    flex: 1 1 100%;
    box-sizing: border-box;
    min-width: 0;
    min-height: 44px;
    padding: 0 12px;
    font: 600 18px system-ui, sans-serif;
    color: #fff;
    background: #14171a;
    border: 1px solid #3a4048;
    border-radius: 0;
    user-select: text;
    -webkit-user-select: text;
}

.dw-panel {
    left: 0;
    right: 0;
    bottom: var(--dw-chips);
    max-height: 60vh;
    display: flex;
    flex-direction: column;
}
.dw-panel-head {
    display: flex;
    align-items: center;
    padding: 0 0 0 12px;
    font: 700 16px system-ui, sans-serif;
    border-bottom: 1px solid #3a4048;
}
.dw-panel-head span { flex: 1; }
.dw-list { overflow-y: auto; flex: 1 1 auto; }
.dw-row {
    display: flex;
    align-items: center;
    min-height: 44px;
    padding-left: 12px;
    border-bottom: 1px solid #2b3138;
}
.dw-row .dw-name { flex: 1; display: flex; align-items: center; gap: 8px; min-width: 0; }
.dw-row .dw-sub { color: #b0b8c0; font-size: 12px; }
.dw-row .dw-size { font-variant-numeric: tabular-nums; padding: 0 8px; }
.dw-row .dw-x { min-width: 44px; padding: 0; }
.dw-row .dw-scale { padding: 0 8px; font-size: 12px; }
.dw-swatch { width: 12px; height: 12px; display: inline-block; }
.dw-row.dw-total { font-weight: 700; padding-right: 52px; }
.dw-empty { padding: 12px; color: #b0b8c0; }
.dw-actions { display: flex; }
.dw-actions .dw-btn { flex: 1 1 0; min-width: 0; }


/* A dimension's value, on the drawing. */
.dw-label {
    padding: 2px 6px;
    font: 700 13px system-ui, sans-serif;
    color: #fff;
    background: rgba(0, 0, 0, 0.75);
    border: 1px solid #ff9800;
    white-space: nowrap;
    pointer-events: none;
}
.dw-label span { color: inherit; }

/* Landscape phone: one short row, so the bar does not hide the bottom of the drawing. */
@media (orientation: landscape) and (max-height: 500px) {
    html.dw-viewer { --dw-chips: calc(44px + env(safe-area-inset-bottom)); }
    .dw-bottom {
        flex-wrap: nowrap;
        padding-top: 4px;
        padding-bottom: calc(4px + env(safe-area-inset-bottom));
    }
    .dw-bottom .dw-text { flex: 1 1 auto; }
    .dw-bottom .dw-tip { display: none; }
    .dw-bottom .dw-btn { flex: 0 0 auto; min-width: 110px; }
    .dw-bottom.dw-ask { flex-wrap: wrap; }
    .dw-bottom.dw-ask .dw-tip { display: block; }
    .dw-bottom.dw-top { padding: calc(4px + env(safe-area-inset-top)) 8px 4px; }
    .dw-input { flex: 1 1 0; }
    .dw-panel { max-height: 70vh; }
}

.dw-magnifier {
    position: fixed;
    z-index: 1001;
    pointer-events: none;
    border: 2px solid #ff9800;
    border-radius: 0;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5);
}

/* The bottom sheet DraftWorks shows when it is opened on a phone. */
.dw-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1002;
    background: rgba(0, 0, 0, 0.55);
}
.dw-sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 1003;
    box-sizing: border-box;
    padding: 20px 16px calc(16px + env(safe-area-inset-bottom));
    display: flex;
    flex-direction: column;
    gap: 12px;
    font: 15px system-ui, sans-serif;
    color: #fff;
    background: #1f2328;
    border-top: 1px solid #3a4048;
    border-radius: 0;
}
.dw-sheet :is(div, span) { color: inherit; }
.dw-sheet .dw-title { font: 700 19px system-ui, sans-serif; }
.dw-sheet .dw-body { color: #c4cbd2; line-height: 1.45; }
.dw-sheet .dw-error { color: #ff8a80; }
.dw-sheet .dw-actions { gap: 8px; }
.dw-sheet .dw-btn { min-height: 48px; font-size: 15px; }

/* A chip's sheet: one big row per tool. */
.dw-tools { gap: 6px; max-height: 80vh; overflow-y: auto; }
.dw-tool {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    min-height: 56px;
    padding: 8px 14px;
    text-align: left;
    color: #fff;
    background: #2b3138;
    border: 1px solid #3a4048;
    border-radius: 0;
    cursor: pointer;
}
.dw-tool:active { background: #3a4048; }
.dw-tool .dw-tool-name { font: 600 16px system-ui, sans-serif; }
.dw-tool .dw-tool-hint { font: 13px system-ui, sans-serif; color: #b0b8c0; }
`;

/** Puts the viewer's styles on the page, once. */
export function useViewerCss() {
    if (document.getElementById("dw-viewer-css")) return;
    const style = document.createElement("style");
    style.id = "dw-viewer-css";
    style.textContent = viewerCss;
    document.head.append(style);
}
