import { expect, test } from "@rstest/core";
import { fileReceiver } from "./handedFile";
import { parseStartupParams } from "./startupParams";

test("check mode needs no link, and only CivilSite has it", () => {
    const params = parseStartupParams("?host=civilsite&mode=check");
    expect(params.mode).toBe("check");
    expect(params.fileUrl).toBeUndefined();
    expect(parseStartupParams("?mode=check").mode).toBeUndefined();
});

test("the pieces come together as one file, byte for byte", async () => {
    const files: File[] = [];
    const receiver = fileReceiver((f) => files.push(f));
    receiver.add(btoa("AC1032\u0000\u00ff"));
    receiver.add(btoa("rest"));
    expect(files).toHaveLength(0);
    receiver.open("1ST FL.dwg");
    expect(files[0].name).toBe("1ST FL.dwg");
    const bytes = new Uint8Array(await files[0].arrayBuffer());
    expect([...bytes]).toEqual([..."AC1032\u0000\u00ffrest"].map((c) => c.charCodeAt(0)));
});

test("a second file does not carry the first one along", () => {
    const files: File[] = [];
    const receiver = fileReceiver((f) => files.push(f));
    receiver.add(btoa("one"));
    receiver.open("a.dwg");
    receiver.add(btoa("three"));
    receiver.open("b.dwg");
    expect(files.map((f) => f.size)).toEqual([3, 5]);
});
