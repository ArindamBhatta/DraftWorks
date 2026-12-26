// Part of the DraftWorks Project, under the AGPL-3.0 License.
// See LICENSE file in the project root for full license information.

// Imported by file, not through "@draftworks/app" or "@draftworks/wasm": this module is
// the body of the drawing-reader worker, and those package indexes would drag the whole
// application - the model, three.js, the geometry kernel - into a worker that needs a
// tokenizer and a DWG decoder. None of these files import anything outside themselves.
import { detectDrawingFormat, dwgVersionName } from "@draftworks/app/src/io/drawingFormat";
import type { DxfDrawing } from "@draftworks/app/src/io/dxf/dxfModel";
import { DxfParseError, readDxf } from "@draftworks/app/src/io/dxf/dxfReader";
import type { DwgWasmOptions } from "@draftworks/wasm/src/dwg";

/**
 * Why a file did not produce a drawing. Each maps to the message the user is shown - see
 * DefaultDataExchange.reportReadFailure - so a worker can say what went wrong without
 * being able to show a toast itself.
 */
export type DrawingReadFailure =
    | { ok: false; reason: "notDrawing" }
    | { ok: false; reason: "dwgVersion" }
    | { ok: false; reason: "dwgUnreadable" }
    | { ok: false; reason: "binaryDxf" }
    | { ok: false; reason: "unsupported" }
    | { ok: false; reason: "error"; message: string };

export type DrawingReadResult = { ok: true; drawing: DxfDrawing } | DrawingReadFailure;

/**
 * Bytes to a parsed drawing: format sniffing, DWG conversion and DXF parsing - everything
 * about an import that does not touch the document, which is why it can run in a worker.
 *
 * Returns plain data either way. A DxfDrawing is plain objects all the way down, so it
 * survives being posted from the worker; an Error would not keep its class, which is why
 * failures come back as reasons rather than thrown.
 */
export async function readDrawingBytes(
    bytes: Uint8Array,
    options?: DwgWasmOptions,
): Promise<DrawingReadResult> {
    let content: string;
    let omitsZeros = false;
    switch (detectDrawingFormat(bytes)) {
        case "dxf":
            content = new TextDecoder("utf-8").decode(bytes);
            break;

        case "dwg": {
            // Checked before loading 6 MB of decoder that could not read it anyway.
            if (dwgVersionName(bytes) === undefined) return { ok: false, reason: "dwgVersion" };
            // Loaded on demand - see the note in packages/wasm/src/dwg.ts.
            const { DwgReadError, dwgToDxf } = await import("@draftworks/wasm/src/dwg");
            try {
                content = await dwgToDxf(bytes, options);
                omitsZeros = true;
            } catch (error) {
                if (error instanceof DwgReadError) return { ok: false, reason: "dwgUnreadable" };
                return { ok: false, reason: "error", message: String(error) };
            }
            break;
        }

        // Binary DXF is a rarity that neither the DXF reader nor the DWG decoder covers,
        // so it gets its own message rather than a generic "not a drawing".
        case "dxf-binary":
            return { ok: false, reason: "binaryDxf" };

        default:
            return { ok: false, reason: "unsupported" };
    }

    try {
        return { ok: true, drawing: readDxf(content, { omitsZeros }) };
    } catch (error) {
        if (error instanceof DxfParseError) return { ok: false, reason: "notDrawing" };
        return { ok: false, reason: "error", message: String(error) };
    }
}
