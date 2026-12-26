import { type BaseUnit, DimensionSetup, type UnitSettings, UnitSetup, type UnitType } from "@draftworks/core";
import { DXF_LENGTH_FORMATS, DXF_UNITS, type DxfDrawing } from "./dxfModel";

const BASE_UNITS: readonly BaseUnit[] = ["mm", "cm", "m", "in", "ft"];
const METRIC: readonly BaseUnit[] = ["mm", "cm", "m"];

/** DIMLUNIT's extra value: decimal, with the separator Windows is set to. */
const WINDOWS_DECIMAL = 6;

/** The unit the file says one of its units is, or undefined when it says none we can be set to. */
export const fileUnit = (insUnits: number): BaseUnit | undefined =>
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
 * Whether the user has to say what the file was drawn in. A metric tag is trusted. An inch
 * or foot tag is not when the dimensions are plain decimals: AutoCAD's imperial template
 * tags every drawing as inches, including the millimetre ones people draw in it.
 */
export function unitIsUnclear(drawing: DxfDrawing): boolean {
    const unit = fileUnit(drawing.insUnits);
    if (unit === undefined) return true;
    return !METRIC.includes(unit) && writtenFormat(drawing) === DXF_LENGTH_FORMATS.decimal;
}

/** The units an imported file sets, or what it changed them to. */
export type ImportedUnits = Pick<UnitSettings, "type" | "baseUnit">;

/**
 * Sets DraftWorks' units to the file's, and returns them if that changed anything. The
 * imported file is the source of truth: coordinates are imported as plain numbers, so
 * reading a millimetre file in inches would dimension an 800 mm column as 66'-8".
 *
 * - A metric file (mm, cm, m) is written in decimal.
 * - An imperial file (in, ft) is written the way `lUnits` says, else in feet and inches.
 * - `answered` is what the user said it was drawn in, and beats what the file says.
 * - A unitless file, or one in a unit DraftWorks cannot be set to, keeps the base unit,
 *   and is written the way its $LUNITS says, if it says.
 *
 * When the format changes between fractions and decimals, every dimension style's
 * precision is carried across with it, so 1/16" becomes four decimal places rather than
 * eight - see `UnitSetup.convertPrecision`.
 */
export function importUnits(insUnits: number, lUnits = 0, answered?: BaseUnit): ImportedUnits | undefined {
    const current = UnitSetup.settings;
    const unit = answered ?? fileUnit(insUnits);
    const written = formatFromLUnits(lUnits);
    const type = unit ? formatFor(unit, written) : written;
    const target: ImportedUnits = { baseUnit: unit ?? current.baseUnit, type: type ?? current.type };
    if (target.baseUnit === current.baseUnit && target.type === current.type) return undefined;

    DimensionSetup.convertPrecision(current.type, target.type);
    UnitSetup.configure({
        ...target,
        precision: UnitSetup.convertPrecision(current.precision, current.type, target.type),
    });
    return target;
}

const formatFor = (unit: BaseUnit, written?: UnitType): UnitType =>
    METRIC.includes(unit) ? "decimal" : (written ?? "architectural");

const formatFromLUnits = (lUnits: number) =>
    (Object.keys(DXF_LENGTH_FORMATS) as (keyof typeof DXF_LENGTH_FORMATS)[]).find(
        (type) => DXF_LENGTH_FORMATS[type] === lUnits,
    );
