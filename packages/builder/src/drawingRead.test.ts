// Part of the DraftWorks Project, under the AGPL-3.0 License.
// See LICENSE file in the project root for full license information.

// readDrawingBytes is the whole of an import that runs in the worker, so what the user is
// told about a bad file is decided here: each kind of file has to come back as the reason
// its message is chosen by, never as a thrown error the worker could not post.

import fs from "node:fs";
import path from "node:path";
import { dxfVec, emptyDrawing, writeDxf } from "@draftworks/app";
import { dxfToDwg } from "@draftworks/wasm";
import { expect, test } from "@rstest/core";
import { readDrawingBytes } from "./drawingRead";

const wasmBinary = fs.readFileSync(path.resolve(import.meta.dirname, "../../wasm/lib/dwg-wasm.wasm"));
const bytes = (text: string) => new TextEncoder().encode(text);

function sampleDxf(): string {
    const drawing = emptyDrawing();
    drawing.layers = [
        {
            name: "0",
            color: 0xffffff,
            off: false,
            frozen: false,
            locked: false,
            plot: true,
            lineType: "CONTINUOUS",
        },
    ];
    drawing.entities = [{ type: "line", layer: "0", start: dxfVec(0, 0), end: dxfVec(10, 5) }];
    return writeDxf(drawing);
}

test("a DXF comes back parsed", async () => {
    const result = await readDrawingBytes(bytes(sampleDxf()));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.drawing.entities.map((e) => e.type)).toEqual(["line"]);
});

test("a DWG is decoded and parsed in the same call", async () => {
    const dwg = await dxfToDwg(sampleDxf(), { wasmBinary });
    const result = await readDrawingBytes(dwg, { wasmBinary });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.drawing.entities.some((e) => e.type === "line")).toBe(true);
});

test("the parsed drawing survives being posted from a worker", async () => {
    // structuredClone is what postMessage does to it; a class instance or a function
    // anywhere inside would either throw here or arrive stripped.
    const result = await readDrawingBytes(bytes(sampleDxf()));
    if (!result.ok) throw new Error("expected a drawing");
    expect(structuredClone(result.drawing)).toEqual(result.drawing);
});

test("each kind of unreadable file names its own reason", async () => {
    expect(await readDrawingBytes(bytes("just some notes, not a drawing"))).toEqual({
        ok: false,
        reason: "unsupported",
    });
    expect(await readDrawingBytes(bytes("AutoCAD Binary DXF\r\n\x1a\0rest"))).toEqual({
        ok: false,
        reason: "binaryDxf",
    });
    // A DWG header with a version code LibreDWG does not know.
    expect(await readDrawingBytes(bytes("AC1099\0\0\0\0\0\0"))).toEqual({ ok: false, reason: "dwgVersion" });
});

test("a DWG too damaged to decode is reported as unreadable, not thrown", async () => {
    const header = bytes("AC1015");
    const garbage = new Uint8Array(4096);
    garbage.set(header);
    for (let i = header.length; i < garbage.length; i++) garbage[i] = (i * 7919) % 251;
    const result = await readDrawingBytes(garbage, { wasmBinary });
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(["dwgUnreadable", "error"]).toContain(result.reason);
});
