import { type DimensionSettings, DimensionSetup, UnitSetup } from "@draftworks/core";
import type { DxfDimStyleRecord } from "./dxfModel";

/** DXF's default for DIMTXT and DIMASZ, for sizes a style here cannot hold as 0. */
const DXF_DEFAULT_SIZE = 0.18;

/**
 * Adds a file's dimension styles to the style table, so its dimensions are drawn at the
 * sizes they were given. Styles the user already has are left alone, for the same reason
 * layers are: importing a file should not restyle other drawings.
 *
 * With `opening`, the file is becoming the drawing rather than being added to one. Its
 * styles then replace ours of the same name, and `current` is the one new dimensions take.
 *
 * `scale` is what the file's content was scaled by to fit the drawing's units.
 *
 * Call after the file's units are in force: DIMDEC is read in the current unit type.
 */
export function importDimensionStyles(
    records: readonly DxfDimStyleRecord[],
    opening = false,
    current?: string,
    scale = 1,
): void {
    DimensionSetup.addStyles(
        records.map((record) => toSettings(record, scale)),
        opening,
    );
    if (opening && current !== undefined) DimensionSetup.setCurrent(current);
}

/**
 * Every setting DIMSCALE multiplies has to be stated here. One left out would come from
 * the current style, which may hold full-size lengths at a scale of 1, and be multiplied
 * a second time by this style's scale.
 */
function toSettings(record: DxfDimStyleRecord, scale: number): Partial<DimensionSettings> & { name: string } {
    return {
        name: record.name,
        overallScale: (record.scale > 0 ? record.scale : 1) * scale,
        textHeight: record.textHeight || DXF_DEFAULT_SIZE,
        textOffset: Math.abs(record.textGap),
        arrowSize: record.arrowSize || DXF_DEFAULT_SIZE,
        extensionOffset: record.extensionOffset,
        extensionBeyondDimLine: record.extensionBeyond,
        extensionLength: record.extensionLength || 1,
        dimLineExtend: record.dimLineExtend,
        centerMark: record.centerMark === 0 ? "none" : record.centerMark < 0 ? "line" : "mark",
        centerMarkSize: Math.abs(record.centerMark) || DXF_DEFAULT_SIZE,
        // DIMDEC is one number for both scales, as LUPREC is: four places is also 1/16".
        precision: UnitSetup.convertPrecision(record.decimals, "decimal", UnitSetup.settings.type),
        measurementScale: record.lengthFactor > 0 ? record.lengthFactor : 1,
        roundOff: Math.max(0, record.roundOff) * scale,
        suppressLeadingZeros: (record.zeroSuppression & 4) !== 0,
        suppressTrailingZeros: (record.zeroSuppression & 8) !== 0,
    };
}
