import { type DimensionSettings, DimensionSetup, UnitSetup } from "@draftworks/core";
import type { DxfDimStyleRecord } from "./dxfModel";

/** DXF's default for DIMTXT and DIMASZ, for sizes a style here cannot hold as 0. */
const DXF_DEFAULT_SIZE = 0.18;

/**
 * Adds a file's dimension styles to the style table, so its dimensions are drawn at the
 * sizes they were given. Styles the user already has are left alone, for the same reason
 * layers are: importing a file should not restyle other drawings.
 *
 * Call after the file's units are in force: DIMDEC is read in the current unit type.
 */
export function importDimensionStyles(records: readonly DxfDimStyleRecord[]): void {
    DimensionSetup.addStyles(records.map(toSettings));
}

/**
 * Every setting DIMSCALE multiplies has to be stated here. One left out would come from
 * the current style, which may hold full-size lengths at a scale of 1, and be multiplied
 * a second time by this style's scale.
 */
function toSettings(record: DxfDimStyleRecord): Partial<DimensionSettings> & { name: string } {
    return {
        name: record.name,
        overallScale: record.scale > 0 ? record.scale : 1,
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
    };
}
