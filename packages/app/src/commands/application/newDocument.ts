import { command, type IApplication, type ICommand } from "@draftworks/core";
import { promptDrawingSetup } from "../drawingSetupFlow";

let count = 1;

@command({
    key: "doc.new",
    icon: "icon-new",
    isApplicationCommand: true,
})
export class NewDocument implements ICommand {
    async execute(app: IApplication): Promise<void> {
        // AutoCAD-style: ask for the drawing's units and dimension style. The drawing is
        // created first because the answers go to the active one, and asking before would
        // change the drawing the user is leaving.
        await app.newDocument(`Drawing${count++}`);
        await promptDrawingSetup();
    }
}
