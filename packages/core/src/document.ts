import type { IApplication } from "./application";
import type { DrawingSettings, History, IDisposable, IPropertyChanged } from "./foundation";
import type { ModelManager } from "./modelManager";
import type { IPicker, ISelection } from "./selection";
import type { Serialized } from "./serialize";
import type { DrawingView, IVisual } from "./visual";

export const DOCUMENT_FILE_EXTENSION = ".cd";
// The DOCUMENT_FILE_EXTENSION constant defines the file extension used for saving and loading documents in the Chili3d application. This extension is used to identify files that contain serialized document data, allowing users to easily recognize and manage their project files.
export const PLUGIN_FILE_EXTENSION = ".chiliplugin";

export interface IDocument extends IPropertyChanged, IDisposable {
    readonly selection: ISelection;
    readonly picker: IPicker;
    readonly id: string;
    readonly history: History;
    readonly visual: IVisual;
    readonly application: IApplication;
    readonly modelManager: ModelManager;
    name: string;
    /** The drawing's own units and dimension styles - see DrawingSetup. */
    setup: DrawingSettings;
    /** Where the drawing was left, to open it at. Undefined for one never seen: it is fitted. */
    lastView?: DrawingView;
    userData?: Record<string, unknown>;
    save(): Promise<void>;
    /** Offers to save first, unless `discard` says the content is being thrown away. */
    close(discard?: boolean): Promise<void>;
    serialize(): Serialized;
}
