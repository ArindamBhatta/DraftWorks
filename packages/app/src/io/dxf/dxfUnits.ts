import { type BaseUnit, DimensionSetup, type UnitSettings, UnitSetup, type UnitType } from "@draftworks/core";
import { DXF_LENGTH_FORMATS, DXF_UNITS } from "./dxfModel";

const BASE_UNITS: readonly BaseUnit[] = ["mm", "cm", "m", "in", "ft"];
const METRIC: readonly BaseUnit[] = ["mm", "cm", "m"];

/** The units an imported file sets, or what it changed them to. */
export type ImportedUnits = Pick<UnitSettings, "type" | "baseUnit">;

/**
 * Sets DraftWorks' units to the file's, and returns them if that changed anything. The
 * imported file is the source of truth: coordinates are imported as plain numbers, so
 * reading a millimetre file in inches would dimension an 800 mm column as 66'-8".
 *
 * - A metric file (mm, cm, m) is written in decimal.
 * - An imperial file (in, ft) is written in feet and inches.
 * - A unitless file, or one in a unit DraftWorks cannot be set to, keeps the base unit,
 *   and is written the way its $LUNITS says, if it says.
 *
 * When the format changes between fractions and decimals, every dimension style's
 * precision is carried across with it, so 1/16" becomes four decimal places rather than
 * eight - see `UnitSetup.convertPrecision`.
 */
export function importUnits(insUnits: number, lUnits = 0): ImportedUnits | undefined {
    const current = UnitSetup.settings;
    const fileUnit = BASE_UNITS.find((candidate) => DXF_UNITS[candidate] === insUnits);
    const type = fileUnit ? formatFor(fileUnit) : formatFromLUnits(lUnits);
    const target: ImportedUnits = { baseUnit: fileUnit ?? current.baseUnit, type: type ?? current.type };
    if (target.baseUnit === current.baseUnit && target.type === current.type) return undefined;

    DimensionSetup.convertPrecision(current.type, target.type);
    UnitSetup.configure({
        ...target,
        precision: UnitSetup.convertPrecision(current.precision, current.type, target.type),
    });
    return target;
}

const formatFor = (unit: BaseUnit): UnitType => (METRIC.includes(unit) ? "decimal" : "architectural");

const formatFromLUnits = (lUnits: number) =>
    (Object.keys(DXF_LENGTH_FORMATS) as (keyof typeof DXF_LENGTH_FORMATS)[]).find(
        (type) => DXF_LENGTH_FORMATS[type] === lUnits,
    );
