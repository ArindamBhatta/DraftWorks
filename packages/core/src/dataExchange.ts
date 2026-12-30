import type { IDocument } from "./document";
import type { BaseUnit, ProgressReporter } from "./foundation";
import type { VisualNode } from "./model";

export interface IDataExchange {
    /**
     * The drawing unit the last imported file was taken to be in, or undefined when it
     * could not be told. For a caller whose sizes depend on it - see openForMeasuring.
     */
    readonly lastImportUnit?: BaseUnit;
    importFormats(): string[];
    exportFormats(): string[];
    /**
     * Into an empty drawing, the file's units and dimension styles become the drawing's; into
     * any other, the content is scaled to fit. `progress`, if given, hears how many of a
     * file's entities are in so far.
     */
    import(document: IDocument, files: FileList | File[], progress?: ProgressReporter): Promise<void>;
    export(type: string, nodes: VisualNode[]): Promise<BlobPart[] | undefined>;
}
