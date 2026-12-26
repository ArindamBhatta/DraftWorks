import {
    addChildren,
    DXF_UNITS,
    dimensionStylesForExport,
    dxfToNodes,
    nodesToDxf,
    unitIsUnclear,
    writeDxf,
} from "@draftworks/app";
import {
    type AskImportUnit,
    type BaseUnit,
    type FolderNode,
    I18n,
    type IDataExchange,
    type IDocument,
    type INode,
    type ProgressReporter,
    PubSub,
    type VisualNode,
    yieldToBrowser,
} from "@draftworks/core";
import type { DrawingReadFailure, DrawingReadResult } from "./drawingRead";
import { DrawingReader } from "./drawingReader";

/**
 * DWG and DXF, both directions.
 *
 * DWG is what drawings are actually exchanged as. It is AutoCAD's native format - closed
 * and undocumented, unlike DXF - but that is a fact about how it has to be handled, not a
 * reason to refuse it. Telling a user to convert their DWG in AutoCAD first is not a
 * workaround, because anyone who has AutoCAD does not need this application. So DWG is
 * imported directly, converted to DXF by LibreDWG compiled to WebAssembly, and handed to
 * the DXF reader. The conversion is invisible and entirely local: nothing is uploaded.
 *
 * Export runs the same path backwards - our DXF writer's output goes through LibreDWG's
 * encoder - and lands on AutoCAD R2000. That is not a default but the ceiling: LibreDWG
 * writes R13-R2000 and nothing above it. The format is labelled with that version rather
 * than left ambiguous, because a user choosing an export format is entitled to know which
 * one they are getting. It costs them nothing, since DWG readers are backward compatible
 * and an R2000 file opens in every AutoCAD released since.
 *
 * The solid-modelling exchange formats that used to be here (STEP, IGES, BREP) are gone:
 * they carry B-Rep solids and surfaces, which is the wrong shape of data for a drawing
 * made of lines, arcs, text and dimensions - a drawing exported to STEP loses every
 * annotation and every layer, which is most of what the drawing was.
 *
 * The reading and writing themselves live in packages/app/src/io/dxf - see the notes
 * there on what survives a round trip.
 */
export class DefaultDataExchange implements IDataExchange {
    lastImportUnit: BaseUnit | undefined;

    importFormats(): string[] {
        // DWG first: it is what the file picker should suggest, because it is what the
        // user is most likely holding.
        return [".dwg", ".dxf"];
    }

    exportFormats(): string[] {
        // DWG first, for the same reason as import: it is what the drawing will be sent
        // on as. The labels these map to live in EXPORT_FORMAT_LABELS.
        return [".dwg", ".dxf"];
    }

    /** Decodes and parses files off the main thread - see DrawingReader. */
    private readonly reader = new DrawingReader();

    async import(
        document: IDocument,
        files: FileList | File[],
        progress?: ProgressReporter,
        askUnit?: AskImportUnit,
    ): Promise<void> {
        for (const file of files) {
            await this.importSingleFile(document, file, progress, askUnit);
        }
    }

    private async importSingleFile(
        document: IDocument,
        file: File,
        progress?: ProgressReporter,
        askUnit?: AskImportUnit,
    ): Promise<void> {
        this.lastImportUnit = undefined;
        let read: DrawingReadResult;
        try {
            read = await this.reader.read(file);
        } catch (error) {
            PubSub.default.pub("showToast", "error.default:{0}", String(error));
            return;
        }
        if (!read.ok) {
            this.reportReadFailure(read, file.name);
            return;
        }

        let result: ReturnType<typeof dxfToNodes>;
        try {
            const { drawing } = read;
            this.lastImportUnit = (Object.keys(DXF_UNITS) as (keyof typeof DXF_UNITS)[]).find(
                (unit): unit is BaseUnit => unit !== "unitless" && DXF_UNITS[unit] === drawing.insUnits,
            );
            let unit: BaseUnit | undefined;
            if (askUnit && drawing.entities.length > 0 && unitIsUnclear(drawing)) {
                unit = await askUnit(file.name, this.lastImportUnit);
                if (unit === undefined) return;
                this.lastImportUnit = unit;
            }
            result = dxfToNodes(document, drawing, file.name, {
                deferChildren: true,
                unit,
                opening: document.modelManager.rootNode.size() === 0,
            });
        } catch (error) {
            PubSub.default.pub("showToast", "error.default:{0}", String(error));
            return;
        }

        if (result.imported === 0) {
            PubSub.default.pub("showToast", "error.import.emptyDxf:{0}", file.name);
            return;
        }

        // The folder goes in empty and is filled a slice at a time. Adding a node is what
        // builds and draws it, and doing tens of thousands in one go would hold the page
        // for seconds; in slices, the page keeps painting and the busy indicator can show
        // how far it has got. Still one transaction - the caller's - so one undo takes
        // the whole import back out.
        document.modelManager.addNode(result.node);
        await this.addInSlices(result.node, result.children, progress);
        document.visual.update();

        // One message for both, because a second toast replaces the first.
        const skipped = result.unsupported.join(", ");
        const newUnit = result.newUnits && `${result.newUnits.type} (${result.newUnits.baseUnit})`;
        if (newUnit && skipped) {
            PubSub.default.pub("showToast", "toast.import.unitChangedAndSkipped:{0}{1}", newUnit, skipped);
        } else if (newUnit) {
            PubSub.default.pub("showToast", "toast.import.unitChanged:{0}", newUnit);
        } else if (skipped) {
            PubSub.default.pub("showToast", "toast.import.skippedEntities:{0}", skipped);
        }
    }

    /**
     * Adds `children` to `folder` in slices of about SLICE_MS each, yielding to the
     * browser in between. Time-based rather than a fixed count because what one node
     * costs varies tenfold between a line and a dimension, and between a desktop and a
     * phone; a slice this long is short enough for the page to feel alive.
     */
    private async addInSlices(folder: FolderNode, children: INode[], progress?: ProgressReporter) {
        const SLICE_MS = 50;
        const STEP = 256;
        let done = 0;
        progress?.(0, children.length);
        while (done < children.length) {
            const sliceStart = performance.now();
            while (done < children.length && performance.now() - sliceStart < SLICE_MS) {
                const next = Math.min(done + STEP, children.length);
                addChildren(folder, children, done, next);
                done = next;
            }
            progress?.(done, children.length);
            if (done < children.length) await yieldToBrowser();
        }
    }

    /** The message for a file that produced no drawing - see DrawingReadFailure. */
    private reportReadFailure(failure: DrawingReadFailure, name: string) {
        switch (failure.reason) {
            case "notDrawing":
                PubSub.default.pub(
                    "showToast",
                    "error.default:{0}",
                    I18n.translate("error.import.notDrawing"),
                );
                return;
            case "dwgVersion":
                PubSub.default.pub("showToast", "error.import.dwgVersion:{0}", name);
                return;
            case "dwgUnreadable":
                PubSub.default.pub(
                    "showToast",
                    "error.default:{0}",
                    I18n.translate("error.import.dwgUnreadable:{0}", name),
                );
                return;
            case "binaryDxf":
                PubSub.default.pub("showToast", "error.import.binaryDxf:{0}", name);
                return;
            case "unsupported":
                PubSub.default.pub("showToast", "error.import.unsupportedFileType:{0}", name);
                return;
            case "error":
                PubSub.default.pub("showToast", "error.default:{0}", failure.message);
                return;
        }
    }

    async export(type: string, nodes: VisualNode[]): Promise<BlobPart[] | undefined> {
        if ((type !== ".dxf" && type !== ".dwg") || nodes.length === 0) return undefined;

        const document = nodes[0].document;
        const { drawing, skipped } = nodesToDxf(nodes, [...document.modelManager.layers]);

        if (drawing.entities.length === 0) {
            PubSub.default.pub("showToast", "error.export.noNodeCanBeExported");
            return undefined;
        }
        if (skipped > 0) {
            PubSub.default.pub("showToast", "toast.export.skippedNodes:{0}", String(skipped));
        }

        // Both formats are written by the DXF writer. DWG is that same text encoded a
        // second time, so anything the writer cannot express is already lost before
        // LibreDWG sees it - the round-trip notes in packages/app/src/io/dxf apply to
        // DWG exactly as they do to DXF.
        const dxf = writeDxf(drawing, { dimensionStyles: dimensionStylesForExport() });
        if (type === ".dxf") return [dxf];

        return this.encodeAsDwg(dxf);
    }

    /**
     * Encodes finished DXF text as an R2000 DWG, or reports a toast and returns undefined.
     *
     * There is no fallback to handing back the DXF instead. The user picked DWG, and a
     * file with a .dwg name that is really DXF inside is worse than a failed export: it
     * gets forwarded to someone whose software opens it by extension.
     */
    private async encodeAsDwg(dxf: string): Promise<BlobPart[] | undefined> {
        // Loaded on demand, the same module the import side uses - see the note in
        // packages/wasm/src/dwg.ts. Encoding takes a moment on a large drawing, which is
        // why export already runs behind the busy indicator.
        const { DwgWriteError, dxfToDwg } = await import("@draftworks/wasm");
        try {
            return [await dxfToDwg(dxf)];
        } catch (error) {
            const message =
                error instanceof DwgWriteError ? I18n.translate("error.export.dwgFailed") : String(error);
            PubSub.default.pub("showToast", "error.default:{0}", message);
            return undefined;
        }
    }
}
