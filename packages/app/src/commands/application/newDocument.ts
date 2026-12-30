import { command, type IApplication, type ICommand } from "@draftworks/core";
import { putAwayOthers } from "../../utils";

/** The app itself opens Drawing1. */
let count = 2;

/**
 * Starts a blank drawing, in the units and dimension style the user last chose. Like AutoCAD,
 * it asks nothing: UNITS and DIMSTYLE are there for a drawing that needs something else.
 */
@command({
    key: "doc.new",
    icon: "icon-file-plus",
    isApplicationCommand: true,
})
export class NewDocument implements ICommand {
    async execute(app: IApplication): Promise<void> {
        const document = await app.newDocument(`Drawing${count++}`);
        await putAwayOthers(app, document);
    }
}
