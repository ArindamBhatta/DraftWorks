import { type IDocument, TextAnnotation, XYZ } from "@draftworks/core";
import { describe, expect, test } from "@rstest/core";
import { type Material, Raycaster, Vector3 } from "three";
import { ThreeText } from "./threeText";
import type { ThreeVisualContext } from "./threeVisualContext";

const createText = () => {
    const annotation = new TextAnnotation({
        document: { modelManager: { currentLayerId: "0" } } as unknown as IDocument,
        annotationType: "text",
        name: "Text",
        content: "BEAM B1",
        position: XYZ.zero,
        height: 2,
    });
    const text = new ThreeText({} as ThreeVisualContext, annotation);
    const label = text.children.find((child) => "element" in child) as unknown as { element: HTMLElement };
    const inner = label.element.firstElementChild as HTMLElement;

    let reads = 0;
    const measured = (value: number) => ({
        get: () => {
            reads++;
            return value;
        },
    });
    Object.defineProperty(inner, "offsetWidth", measured(80));
    Object.defineProperty(inner, "offsetHeight", measured(20));
    return { text, inner, reads: () => reads };
};

describe("ThreeText.updateScale", () => {
    /**
     * Reading a size right after writing one makes the browser lay out the whole page.
     * Doing both per text froze every zoom step of a large drawing for some 20 seconds.
     */
    test("resizes without measuring; measuring is left to fitHitPlane", () => {
        const { text, inner, reads } = createText();

        expect(text.updateScale(20)).toBe(true);
        expect(inner.style.fontSize).toBe("40px");
        expect(reads()).toBe(0);

        text.fitHitPlane();
        expect(reads()).toBeGreaterThan(0);
        const plane = text.wholeVisual()[0];
        expect(plane.scale.x).toBeCloseTo(4);
        expect(plane.scale.y).toBeCloseTo(1);
        text.dispose();
    });

    /** Android's WebView draws no font below 8px, so tiny text is scaled down instead. */
    test("keeps shrinking below the browser's minimum font size", () => {
        const { text, inner } = createText();

        text.updateScale(1.5);
        expect(inner.style.fontSize).toBe("24px");
        expect(inner.style.transform).toContain("scale(0.125)");

        // 80 x 20 laid out, drawn at an eighth of that.
        text.fitHitPlane();
        const plane = text.wholeVisual()[0];
        expect(plane.scale.x).toBeCloseTo(10 / 1.5);
        expect(plane.scale.y).toBeCloseTo(2.5 / 1.5);
        text.dispose();
    });

    test("reports nothing to fit while the zoom has not moved", () => {
        const { text } = createText();
        expect(text.updateScale(10)).toBe(true);
        expect(text.updateScale(10)).toBe(false);
        expect(text.updateScale(0)).toBe(false);
        text.dispose();
    });

    /** A see-through quad was still drawn, twice per text per frame. */
    test("the pick quad is never drawn but still found by a tap", () => {
        const { text } = createText();
        text.updateScale(20);
        text.fitHitPlane();
        text.updateMatrixWorld(true);
        const plane = text.wholeVisual()[0];
        expect((plane.material as Material).visible).toBe(false);
        const ray = new Raycaster(new Vector3(1, 0.5, 10), new Vector3(0, 0, -1));
        ray.layers.enableAll();
        expect(ray.intersectObject(plane)).toHaveLength(1);
        text.dispose();
    });
});
