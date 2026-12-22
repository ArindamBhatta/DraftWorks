import {
    DEFAULT_DIMENSION_SETTINGS,
    DimensionSetup,
    type IDocument,
    ObjectStorage,
    UnitSetup,
} from "@draftworks/core";
import { beforeEach, expect, test } from "@rstest/core";
import { DXF_LENGTH_FORMATS, DXF_UNITS, dxfVec, emptyDrawing } from "./dxfModel";
import { dxfToNodes } from "./dxfToNodes";
import { importUnits } from "./dxfUnits";

beforeEach(() => {
    UnitSetup.configure({ type: "architectural", baseUnit: "in", precision: 16 });
    ObjectStorage.default.setValue("dimensionStyles", {
        current: "Standard",
        styles: [{ ...DEFAULT_DIMENSION_SETTINGS, precision: 16 }],
    });
    DimensionSetup.restore();
});

test("a millimetre file is measured, and written, in decimal millimetres", () => {
    expect(UnitSetup.formatLength(800)).toBe(`66'-8"`);

    expect(importUnits(DXF_UNITS.mm)).toEqual({ type: "decimal", baseUnit: "mm" });

    expect(UnitSetup.settings).toEqual({ type: "decimal", baseUnit: "mm", precision: 4 });
    expect(DimensionSetup.formatLength(800)).toBe("800.0000");
});

test("every metric unit is written in decimal", () => {
    for (const unit of ["cm", "m"] as const) {
        UnitSetup.configure({ type: "architectural", baseUnit: "in", precision: 16 });
        expect(importUnits(DXF_UNITS[unit])).toEqual({ type: "decimal", baseUnit: unit });
    }
});

test("an inch or foot file is written in feet and inches", () => {
    UnitSetup.configure({ type: "decimal", baseUnit: "mm", precision: 4 });
    DimensionSetup.convertPrecision("architectural", "decimal");

    expect(importUnits(DXF_UNITS.in)).toEqual({ type: "architectural", baseUnit: "in" });
    expect(UnitSetup.settings.precision).toBe(16);
    expect(DimensionSetup.formatLength(30.5)).toBe(`2'-6 1/2"`);

    expect(importUnits(DXF_UNITS.ft)).toEqual({ type: "architectural", baseUnit: "ft" });
    expect(DimensionSetup.formatLength(2.5)).toBe(`2'-6"`);
});

test("every dimension style changes to decimal with the drawing", () => {
    DimensionSetup.createStyle("Eighths");
    DimensionSetup.modify("Eighths", { precision: 8 });

    importUnits(DXF_UNITS.mm);

    // 1/8" is three places, not the eight that the same number would mean in decimal.
    expect(DimensionSetup.style("Standard")?.precision).toBe(4);
    expect(DimensionSetup.style("Eighths")?.precision).toBe(3);
});

test("a file already in the current units reports no change", () => {
    expect(importUnits(DXF_UNITS.in)).toBeUndefined();
    expect(DimensionSetup.style("Standard")?.precision).toBe(16);
});

test("a unitless file is written the way its $LUNITS says", () => {
    expect(importUnits(DXF_UNITS.unitless, DXF_LENGTH_FORMATS.decimal)).toEqual({
        type: "decimal",
        baseUnit: "in",
    });
});

test("a unitless file that says nothing, or a unit that cannot be set, leaves the setting alone", () => {
    const miles = 3;
    for (const insUnits of [DXF_UNITS.unitless, miles]) {
        expect(importUnits(insUnits)).toBeUndefined();
        expect(UnitSetup.settings).toEqual({ type: "architectural", baseUnit: "in", precision: 16 });
    }
});

/** Imports a drawing, and returns the base unit in force when its nodes were drawn. */
function unitWhenDrawn(withContent: boolean) {
    let unit: string | undefined;
    const document = {
        modelManager: {
            layers: [],
            currentLayerId: "0",
            ensureDefaultLayer: () => ({ id: "0" }),
            notifyNodeChanged: () => {
                unit = UnitSetup.settings.baseUnit;
            },
        },
        history: { disabled: true },
    } as unknown as IDocument;

    const drawing = emptyDrawing();
    drawing.insUnits = DXF_UNITS.mm;
    if (withContent) {
        drawing.entities.push({
            type: "dimension",
            layer: "0",
            dimensionType: "linear",
            definitionPoint: dxfVec(800, 200),
            textMidPoint: dxfVec(400, 230),
            point1: dxfVec(0, 0),
            point2: dxfVec(800, 0),
            rotation: 0,
            normal: dxfVec(0, 0, 1),
        });
    }
    const { newUnits } = dxfToNodes(document, drawing, "test.dxf");
    return { unit, newUnits };
}

test("the unit is switched before the dimensions are drawn", () => {
    // A label is written when its dimension is drawn, and is not rewritten afterwards.
    expect(unitWhenDrawn(true)).toEqual({ unit: "mm", newUnits: { type: "decimal", baseUnit: "mm" } });
});

test("a file with nothing to import does not change the unit", () => {
    expect(unitWhenDrawn(false).newUnits).toBeUndefined();
    expect(UnitSetup.settings.baseUnit).toBe("in");
});
