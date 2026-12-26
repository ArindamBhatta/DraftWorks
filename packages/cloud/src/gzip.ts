import type { Serialized } from "@draftworks/core";

/** A drawing as the file the cloud keeps. Drawings are repetitive text, so this is worth a lot. */
export async function packDrawing(data: Serialized): Promise<Blob> {
    const stream = new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream("gzip"));
    return new Blob([await new Response(stream).arrayBuffer()], { type: "application/gzip" });
}

export async function unpackDrawing(file: Blob): Promise<Serialized> {
    const stream = file.stream().pipeThrough(new DecompressionStream("gzip"));
    return JSON.parse(await new Response(stream).text());
}
