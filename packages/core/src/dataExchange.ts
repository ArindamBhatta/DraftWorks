import type { IDocument } from "./document";
import type { ProgressReporter } from "./foundation";
import type { VisualNode } from "./model";

export interface IDataExchange {
    importFormats(): string[];
    exportFormats(): string[];
    /** `progress`, if given, hears how many of a file's entities are in so far. */
    import(document: IDocument, files: FileList | File[], progress?: ProgressReporter): Promise<void>;
    export(type: string, nodes: VisualNode[]): Promise<BlobPart[] | undefined>;
}
