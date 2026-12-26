import type { IDocument } from "./document";
import type { BaseUnit, ProgressReporter } from "./foundation";
import type { VisualNode } from "./model";

/**
 * Asks what a file was drawn in, when the file itself is unclear. `stated` is the unit it
 * claims, if any. Undefined means the user backed out of importing it.
 */
export type AskImportUnit = (fileName: string, stated: BaseUnit | undefined) => Promise<BaseUnit | undefined>;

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
    /**
     * `progress`, if given, hears how many of a file's entities are in so far. Without
     * `askUnit`, a file whose unit is unclear is taken at its word.
     */
    import(
        document: IDocument,
        files: FileList | File[],
        progress?: ProgressReporter,
        askUnit?: AskImportUnit,
    ): Promise<void>;
    export(type: string, nodes: VisualNode[]): Promise<BlobPart[] | undefined>;
}
