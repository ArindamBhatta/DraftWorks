import {
    DEFAULT_DIMENSION_SETTINGS,
    type DimensionAnnotation,
    DimensionSetup,
    type IDocument,
    ObjectStorage,
    UnitSetup,
} from "@draftworks/core";
import { beforeEach, expect, test } from "@rstest/core";
import { DXF_LENGTH_FORMATS, DXF_UNITS, dxfVec, emptyDrawing } from "./dxfModel";
import { dxfToNodes } from "./dxfToNodes";
import { applyFileUnits, drawnUnit } from "./dxfUnits";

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

    applyFileUnits("mm");

    expect(UnitSetup.settings).toEqual({ type: "decimal", baseUnit: "mm", precision: 4 });
    expect(DimensionSetup.formatLength(800)).toBe("800.0000");
});

test("every metric unit is written in decimal", () => {
    for (const baseUnit of ["cm", "m"] as const) {
        UnitSetup.configure({ type: "architectural", baseUnit: "in", precision: 16 });
        applyFileUnits(baseUnit, DXF_LENGTH_FORMATS.engineering);
        expect(UnitSetup.settings).toMatchObject({ type: "decimal", baseUnit });
    }
});

test("an inch or foot file is written in feet and inches", () => {
    UnitSetup.configure({ type: "decimal", baseUnit: "mm", precision: 4 });
    DimensionSetup.convertPrecision("architectural", "decimal");

    applyFileUnits("in");
    expect(UnitSetup.settings).toEqual({ type: "architectural", baseUnit: "in", precision: 16 });
    expect(DimensionSetup.formatLength(30.5)).toBe(`2'-6 1/2"`);

    applyFileUnits("ft");
    expect(DimensionSetup.formatLength(2.5)).toBe(`2'-6"`);
});

test("every dimension style changes to decimal with the drawing", () => {
    DimensionSetup.createStyle("Eighths");
    DimensionSetup.modify("Eighths", { precision: 8 });

    applyFileUnits("mm");

    // 1/8" is three places, not the eight that the same number would mean in decimal.
    expect(DimensionSetup.style("Standard")?.precision).toBe(4);
    expect(DimensionSetup.style("Eighths")?.precision).toBe(3);
});

test("a file in the current units keeps its precision", () => {
    applyFileUnits("in");
    expect(DimensionSetup.style("Standard")?.precision).toBe(16);
});

test("a file in a unit that cannot be set keeps the base unit, written as the file says", () => {
    applyFileUnits(undefined, DXF_LENGTH_FORMATS.engineering);
    expect(UnitSetup.settings).toMatchObject({ type: "engineering", baseUnit: "in" });
    applyFileUnits(undefined);
    expect(UnitSetup.settings).toMatchObject({ type: "decimal", baseUnit: "in" });
});

/** Brings in one 800 mm dimension, and returns the base unit in force when it was drawn. */
function importDimension(opening: boolean, withContent = true) {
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

    const drawing = file(DXF_UNITS.mm);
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
    const { children } = dxfToNodes(document, drawing, "test.dxf", { opening });
    return { unit, dimension: children[0] as DimensionAnnotation };
}

test("the unit is switched before the dimensions are drawn", () => {
    // A label is written when its dimension is drawn, and is not rewritten afterwards.
    const { unit, dimension } = importDimension(true);
    expect(unit).toBe("mm");
    expect(dimension.endPoint.x).toBe(800);
});

test("a file with nothing in it does not change the unit", () => {
    importDimension(true, false);
    expect(UnitSetup.settings.baseUnit).toBe("in");
});

test("inserting into a drawing scales the content and leaves the drawing's units alone", () => {
    const before = UnitSetup.settings;
    const { dimension } = importDimension(false);
    expect(dimension.endPoint.x).toBeCloseTo(800 / 25.4);
    expect(UnitSetup.settings).toEqual(before);
    // Its dimension text shrinks with it: 2 mm, in inches.
    expect(DimensionSetup.style("Site")?.overallScale).toBeCloseTo(1 / 25.4);
});

/** A file by its unit tag, its $LUNITS, and how its current dimension style writes lengths. */
function file(insUnits: number, lUnits = 0, styleFormat = 0, scale = 1) {
    const drawing = emptyDrawing();
    drawing.insUnits = insUnits;
    drawing.lUnits = lUnits;
    drawing.currentDimStyle = "SITE";
    drawing.dimStyles = [
        {
            name: "Site",
            scale,
            arrowSize: 2,
            extensionOffset: 1,
            extensionBeyond: 1,
            dimLineExtend: 0,
            extensionLength: 1,
            textHeight: 2,
            centerMark: 0,
            textGap: 1,
            decimals: 0,
            lengthFormat: styleFormat,
            lengthFactor: 1,
            roundOff: 0,
            zeroSuppression: 0,
        },
    ];
    return drawing;
}

test("a file's unit is worked out from the file, without asking", () => {
    const { decimal, engineering, architectural } = DXF_LENGTH_FORMATS;
    expect(drawnUnit(file(DXF_UNITS.mm, engineering))).toBe("mm");
    expect(drawnUnit(file(DXF_UNITS.in, architectural, architectural))).toBe("in");
    expect(drawnUnit(file(DXF_UNITS.in, decimal))).toBe("in");

    // Tagged as inches by AutoCAD's template, with 2 mm text drawn at 1:100.
    expect(drawnUnit(file(DXF_UNITS.in, decimal, decimal, 100))).toBe("mm");
    // The dimension style is what the drafter reads, so it outranks $LUNITS.
    expect(drawnUnit(file(DXF_UNITS.in, decimal, architectural, 100))).toBe("in");

    expect(drawnUnit(file(DXF_UNITS.unitless, decimal))).toBe("mm");
    expect(drawnUnit(file(DXF_UNITS.unitless, engineering))).toBeUndefined();
    const miles = 3;
    expect(drawnUnit(file(miles, decimal))).toBeUndefined();
});

test("a 3400 mm wall reads 3400, whatever the app was set to", () => {
    UnitSetup.configure({ type: "engineering", baseUnit: "in", precision: 8 });
    expect(DimensionSetup.formatLength(3400, 8)).toBe("283.33333333'");

    applyFileUnits("mm", DXF_LENGTH_FORMATS.engineering);

    expect(UnitSetup.settings).toMatchObject({ type: "decimal", baseUnit: "mm" });
    expect(DimensionSetup.formatLength(3400, 0)).toBe("3400");
});

test("an old 1/16 inch precision does not become sixteen or eight decimals", () => {
    UnitSetup.configure({ type: "decimal", baseUnit: "mm", precision: 4 });
    expect(DimensionSetup.formatLength(3400, 16)).toBe("3400.0000");
});
