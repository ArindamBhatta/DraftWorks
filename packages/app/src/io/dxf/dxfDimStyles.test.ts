import { DEFAULT_DIMENSION_SETTINGS, DimensionSetup, ObjectStorage, UnitSetup } from "@draftworks/core";
import { beforeEach, expect, test } from "@rstest/core";
import { importDimensionStyles } from "./dxfDimStyles";
import { readDxf } from "./dxfReader";

/** A DXF holding one DIMSTYLE table; each style is its `code value` pairs. */
const withStyles = (...styles: string[][]) =>
    [
        ...["0 SECTION", "2 TABLES", "0 TABLE", "2 DIMSTYLE"],
        ...styles.flatMap((style) => ["0 DIMSTYLE", ...style]),
        ...["0 ENDTAB", "0 ENDSEC", "0 EOF"],
    ]
        .map((pair) => pair.replace(" ", "\n"))
        .join("\n");

const importStyles = (...styles: string[][]) =>
    importDimensionStyles(readDxf(withStyles(...styles)).dimStyles);

beforeEach(() => {
    ObjectStorage.default.setValue("dimensionStyles", {
        current: "Standard",
        styles: [{ ...DEFAULT_DIMENSION_SETTINGS }],
    });
    DimensionSetup.restore();
});

test("an imported style keeps the sizes and scale the file gave it", () => {
    importStyles(["2 S-DIM-30", "40 30", "41 2", "42 1", "44 1", "140 2", "147 0.5"]);

    expect(DimensionSetup.styleFor("S-DIM-30")).toMatchObject({
        name: "S-DIM-30",
        overallScale: 30,
        arrowSize: 2,
        extensionOffset: 1,
        extensionBeyondDimLine: 1,
        textHeight: 2,
        textOffset: 0.5,
    });
    expect(DimensionSetup.currentStyleName).toBe("Standard");
});

test("a style the user already has is not changed", () => {
    importStyles(["2 STANDARD", "140 99"], ["2 Mine", "140 3"]);
    importStyles(["2 mine", "140 99"]);

    expect(DimensionSetup.style("Standard")?.textHeight).toBe(DEFAULT_DIMENSION_SETTINGS.textHeight);
    expect(DimensionSetup.style("Mine")?.textHeight).toBe(3);
    expect(DimensionSetup.styles).toHaveLength(2);
});

test("a scale of 0 draws at the style's own sizes", () => {
    importStyles(["2 Annotative", "40 0", "140 150"]);

    expect(DimensionSetup.style("Annotative")).toMatchObject({ overallScale: 1, textHeight: 150 });
});

test("no size is taken from a current style drawn at another scale", () => {
    DimensionSetup.configure({
        centerMarkSize: 250,
        extensionLength: 250,
        dimLineExtend: 250,
        arrowSize: 250,
    });

    importStyles(["2 Scaled", "40 100", "41 0", "140 2.5"]);

    const style = DimensionSetup.styleFor("Scaled");
    expect(style.centerMarkSize).toBeLessThan(3);
    expect(style.arrowSize).toBeLessThan(3);
    expect(style.extensionLength).toBeLessThan(3);
    expect(style.dimLineExtend).toBe(0);
});

test("affixes the file does not state still follow the current style", () => {
    DimensionSetup.configure({ suffix: "'" });

    importStyles(["2 Site", "140 2"]);

    expect(DimensionSetup.styleFor("Site")).toMatchObject({ suffix: "'" });
});

test("a style with no usable name is skipped and the rest are still imported", () => {
    importStyles(["140 5"], ["2 a|b", "140 5"], ["2 Good", "140 5"]);

    expect(DimensionSetup.styleNames).toEqual(["Good", "Standard"]);
});

test("an imported style writes as many places as its DIMDEC, in the drawing's format", () => {
    UnitSetup.configure({ type: "decimal", baseUnit: "mm", precision: 4 });
    importStyles(["2 Metric", "271 2"]);
    expect(DimensionSetup.style("Metric")?.precision).toBe(2);

    UnitSetup.configure({ type: "architectural", baseUnit: "in", precision: 16 });
    importStyles(["2 Imperial", "271 3"]);
    expect(DimensionSetup.style("Imperial")?.precision).toBe(8);
});

test("opening a file takes its styles over ours, and its current one for new dimensions", () => {
    DimensionSetup.configure({ suffix: "'" });
    const { dimStyles } = readDxf(withStyles(["2 Standard", "140 99"], ["2 MNC", "140 3"]));

    importDimensionStyles(dimStyles, true, "mnc");

    expect(DimensionSetup.currentStyleName).toBe("MNC");
    expect(DimensionSetup.style("Standard")?.textHeight).toBe(99);
    expect(DimensionSetup.style("MNC")?.suffix).toBe("");
});

test("no decimals stays no decimals when the file came from a DWG", () => {
    UnitSetup.configure({ type: "decimal", baseUnit: "mm", precision: 4 });
    // LibreDWG leaves the 0 out; in a real DXF the same gap means the default, 4.
    const dxf = withStyles(["2 Whole", "140 3"]);
    importDimensionStyles(readDxf(dxf, { omitsZeros: true }).dimStyles);
    expect(DimensionSetup.labelText(3400, "length", "", DimensionSetup.style("Whole"))).toBe("3400");
    expect(readDxf(dxf).dimStyles[0].decimals).toBe(4);
});

test("a style's length factor, rounding and dropped zeros are applied to what it writes", () => {
    UnitSetup.configure({ type: "decimal", baseUnit: "mm", precision: 4 });
    importStyles(["2 Detail", "271 2", "144 0.5", "45 5", "78 8"]);
    expect(DimensionSetup.labelText(3404, "length", "", DimensionSetup.style("Detail"))).toBe("1700");
});
