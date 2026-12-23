import type { IDocument } from "./document";
import type { BaseUnit, ProgressReporter } from "./foundation";
import type { VisualNode } from "./model";

export interface IDataExchange {
    /**
     * The drawing unit the last imported file said it was in ($INSUNITS), or undefined
     * when it said nothing (unitless) or used a unit DraftWorks has no setting for.
     * Import already switches the app to the file's units where it can; this is for a
     * caller that needs to know what the file itself said - see openForMeasuring.
     */
    readonly lastImportUnit?: BaseUnit;
    importFormats(): string[];
    exportFormats(): string[];
    /** `progress`, if given, hears how many of a file's entities are in so far. */
    import(document: IDocument, files: FileList | File[], progress?: ProgressReporter): Promise<void>;
    export(type: string, nodes: VisualNode[]): Promise<BlobPart[] | undefined>;
}
