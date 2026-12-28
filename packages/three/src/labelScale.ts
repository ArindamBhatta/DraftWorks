/**
 * The smallest font size ever handed to the browser, in CSS pixels.
 *
 * Browsers may refuse to draw text below a minimum of their own: Android's WebView has one
 * of 8px by default, and desktop Chrome lets the user set it as high as 24px. A label that
 * hits it stops shrinking while the drawing goes on, until the texts cover the plan.
 */
const MIN_FONT_PX = 24;

/**
 * Splits a wanted text size into a font size the browser will honour and the CSS scale
 * that takes it down to the wanted one. Transforms are not subject to the minimum.
 */
export function labelScale(px: number): { fontPx: number; scale: number } {
    const fontPx = Math.max(px, MIN_FONT_PX);
    return { fontPx, scale: px / fontPx };
}
