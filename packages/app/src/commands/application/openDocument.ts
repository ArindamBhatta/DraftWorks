import {
    command,
    DOCUMENT_FILE_EXTENSION,
    type IApplication,
    type ICommand,
    readFilesAsync,
} from "@draftworks/core";
import { openFiles } from "../../utils";

@command({
    key: "doc.open",
    icon: "icon-folder-open",
    isApplicationCommand: true,
})
export class OpenDocument implements ICommand {
    async execute(app: IApplication): Promise<void> {
        const formats = [...app.dataExchange.importFormats(), DOCUMENT_FILE_EXTENSION];
        const files = await readFilesAsync(formats.join(","), true);
        if (files.isOk) openFiles(app, files.value);
    }
}
