import type { IDocument } from "./document";
import type { BaseUnit } from "./foundation";
import type { VisualNode } from "./model";

export interface IDataExchange {
    /**
     * The drawing unit the last imported file said it was in ($INSUNITS), or undefined
     * when it said nothing (unitless) or used a unit DraftWorks has no setting for.
     * Import does not apply it: opening a drawing for a host does - see openForHost.
     */
    readonly lastImportUnit?: BaseUnit;
    importFormats(): string[];
    exportFormats(): string[];
    import(document: IDocument, files: FileList | File[]): Promise<void>;
    export(type: string, nodes: VisualNode[]): Promise<BlobPart[] | undefined>;
}
