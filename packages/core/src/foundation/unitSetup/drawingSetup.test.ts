// A drawing keeps its own units and dimension styles. What can go wrong is quiet: another
// drawing's settings leaking in, or an imported file becoming everybody's default.

import { beforeEach, expect, test } from "@rstest/core";
import { ObjectStorage } from "../objectStorage";
import { PubSub } from "../pubsub";
import { withoutSavingDefaults } from "./defaults";
import { DEFAULT_DIMENSION_SETTINGS } from "./dimensionStyle";
import { DimensionSetup, DrawingSetup } from "./drawingSetup";
import { UnitSetup } from "./unitSetup";

beforeEach(() => {
    UnitSetup.configure({ type: "architectural", baseUnit: "in", precision: 16 });
    ObjectStorage.default.setValue("dimensionStyles", {
        current: "Standard",
        styles: [DEFAULT_DIMENSION_SETTINGS],
    });
    DimensionSetup.restore();
});

/** Sets up a millimetre drawing the way an import does, and returns its settings. */
const millimetreDrawing = () =>
    withoutSavingDefaults(() => {
        UnitSetup.configure({ type: "decimal", baseUnit: "mm", precision: 0 });
        DimensionSetup.addStyles([{ name: "MNC", precision: 0 }], true);
        DimensionSetup.setCurrent("MNC");
        return DrawingSetup.capture();
    });

test("a drawing's units and styles survive being saved and opened after another drawing", () => {
    const saved = JSON.parse(JSON.stringify(millimetreDrawing()));
    DrawingSetup.restoreDefaults();
    expect(DimensionSetup.labelText(3400)).toBe(`283'-4"`);

    DrawingSetup.apply(saved);
    expect(DimensionSetup.labelText(3400)).toBe("3400");
    expect(DimensionSetup.currentStyleName).toBe("MNC");
});

test("neither importing nor opening a drawing changes what new ones start with", () => {
    DrawingSetup.apply(millimetreDrawing());
    DrawingSetup.restoreDefaults();
    expect(UnitSetup.settings.baseUnit).toBe("in");
    expect(DimensionSetup.styleNames).toEqual(["Standard"]);
});

test("a change to the drawing is announced, and putting its settings back is not", () => {
    let changes = 0;
    const count = () => changes++;
    PubSub.default.sub("drawingSetupChanged", count);
    const settings = DrawingSetup.capture();
    DrawingSetup.apply(settings);
    DrawingSetup.restoreDefaults();
    expect(changes).toBe(0);

    UnitSetup.configure({ type: "decimal" });
    DimensionSetup.configure({ textHeight: 5 });
    expect(changes).toBe(2);
    PubSub.default.remove("drawingSetupChanged", count);
});

test("damaged settings in a file leave the units usable", () => {
    DrawingSetup.apply({ units: { type: "cubits", baseUnit: "ell", precision: 2 } as any });
    expect(UnitSetup.settings).toMatchObject({ type: "architectural", baseUnit: "in" });
});

test("without saved defaults, a new drawing does not take after the last one", () => {
    ObjectStorage.default.remove("unitSetup");
    ObjectStorage.default.remove("dimensionStyles");
    DrawingSetup.apply(millimetreDrawing());
    DrawingSetup.restoreDefaults();
    expect(UnitSetup.settings).toEqual({ type: "architectural", baseUnit: "in", precision: 16 });
    expect(DimensionSetup.styleNames).toEqual(["Standard"]);
});
