import { expect, test } from "@rstest/core";
import { fileNameFromUrl } from "./utils";

test("the file name comes from the path, not the query string", () => {
    expect(
        fileNameFromUrl("https://x.supabase.co/storage/v1/object/sign/drawings/p1/d7.dwg?token=a.b.c"),
    ).toBe("d7.dwg");
    expect(fileNameFromUrl("https://example.com/plans/1ST%20FL.dxf#view")).toBe("1ST FL.dxf");
});

test("a url with no file name gives undefined", () => {
    expect(fileNameFromUrl("https://example.com/plans/")).toBeUndefined();
    expect(fileNameFromUrl("https://example.com/download?file=a.dwg")).toBeUndefined();
});
