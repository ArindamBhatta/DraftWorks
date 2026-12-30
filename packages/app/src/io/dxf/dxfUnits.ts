import { type BaseUnit, DimensionSetup, UnitSetup, type UnitType } from "@draftworks/core";
import { DXF_LENGTH_FORMATS, DXF_UNITS, type DxfDimStyleRecord, type DxfDrawing } from "./dxfModel";

const BASE_UNITS: readonly BaseUnit[] = ["mm", "cm", "m", "in", "ft"];
const METRIC: readonly BaseUnit[] = ["mm", "cm", "m"];

/** DIMLUNIT's extra value: decimal, with the separator Windows is set to. */
const WINDOWS_DECIMAL = 6;

/** The unit the file says one of its units is, or undefined when it says none we can be set to. */
const fileUnit = (insUnits: number): BaseUnit | undefined =>
    BASE_UNITS.find((unit) => DXF_UNITS[unit] === insUnits);

/**
 * How the file writes its lengths, as DXF_LENGTH_FORMATS. Its current dimension style is
 * asked first: that is what the drafter reads on the drawing, and it is often decimal in a
 * file whose $LUNITS is something else.
 */
export function writtenFormat(drawing: DxfDrawing): number {
    const name = drawing.currentDimStyle?.toUpperCase();
    const style = drawing.dimStyles.find((candidate) => candidate.name.toUpperCase() === name);
    const format = style?.lengthFormat || drawing.lUnits;
    return format === WINDOWS_DECIMAL ? DXF_LENGTH_FORMATS.decimal : format;
}

/**
 * Whether a dimension style's sizes only make sense in millimetres: text an inch high or more
 * on paper, or fifty inches high in the drawing.
 */
const isMillimetreStyle = ({ scale, textHeight }: DxfDimStyleRecord) =>
    scale > 1 ? textHeight >= 1 : textHeight >= 50;

/**
 * What one unit of the file is, or undefined when it is in a unit DraftWorks cannot be set to.
 * Nobody is asked, as AutoCAD asks nobody. The lengths on screen do not depend on the answer
 * for a file written in decimals; plotting to scale and measured areas do, so two tags are
 * not taken at their word:
 *
 * - AutoCAD's imperial template tags every drawing as inches, including the millimetre ones
 *   people draw in it. Decimals and millimetre-sized dimension styles give those away.
 * - A decimal file with no unit is taken as millimetres, which is what site drawings are in.
 */
export function drawnUnit(drawing: DxfDrawing): BaseUnit | undefined {
    const unit = fileUnit(drawing.insUnits);
    if (unit !== undefined && METRIC.includes(unit)) return unit;

    const format = writtenFormat(drawing);
    if (drawing.insUnits === DXF_UNITS.unitless) {
        return format === 0 || format === DXF_LENGTH_FORMATS.decimal ? "mm" : undefined;
    }
    const isMislabelled =
        unit !== undefined &&
        format === DXF_LENGTH_FORMATS.decimal &&
        drawing.dimStyles.some(isMillimetreStyle);
    return isMislabelled ? "mm" : unit;
}

/**
 * Sets the drawing's units to those of the file it is opened from. Coordinates are read as
 * plain numbers, so reading a millimetre file in inches would dimension an 800 mm column as
 * 66'-8".
 *
 * - A metric file (mm, cm, m) is written in decimal.
 * - An imperial file (in, ft) is written the way `lUnits` says, else in feet and inches.
 * - A file whose unit is not known keeps the base unit, and is written the way `lUnits` says,
 *   else in decimal, which is AutoCAD's own default.
 *
 * When the format changes between fractions and decimals, every dimension style's
 * precision is carried across with it, so 1/16" becomes four decimal places rather than
 * eight - see `UnitSetup.convertPrecision`.
 */
export function applyFileUnits(unit: BaseUnit | undefined, lUnits = 0): void {
    const current = UnitSetup.settings;
    const type = formatFor(unit, formatFromLUnits(lUnits));

    DimensionSetup.convertPrecision(current.type, type);
    UnitSetup.configure({
        baseUnit: unit ?? current.baseUnit,
        type,
        precision: UnitSetup.convertPrecision(current.precision, current.type, type),
    });
}

/** How much to scale a file's content by when it is inserted into a drawing in other units. */
export function insertionScale(unit: BaseUnit | undefined): number {
    if (unit === undefined || unit === UnitSetup.settings.baseUnit) return 1;
    return UnitSetup.millimetresPerUnit({ baseUnit: unit }) / UnitSetup.millimetresPerUnit();
}

function formatFor(unit: BaseUnit | undefined, written: UnitType | undefined): UnitType {
    if (unit === undefined) return written ?? "decimal";
    return METRIC.includes(unit) ? "decimal" : (written ?? "architectural");
}

const formatFromLUnits = (lUnits: number) =>
    (Object.keys(DXF_LENGTH_FORMATS) as (keyof typeof DXF_LENGTH_FORMATS)[]).find(
        (type) => DXF_LENGTH_FORMATS[type] === lUnits,
    );
