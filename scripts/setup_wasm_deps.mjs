import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execAsync } from "./common.mjs";

const CPP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../cpp/");
const BUILD_DIR = path.resolve(CPP_ROOT, "build");

const EMSDK_DIR_NAME = "emsdk";
const EMSDK_DIR = path.resolve(BUILD_DIR, EMSDK_DIR_NAME);

const OCCT_DIR_NAME = "occt";
const OCCT_DIR = path.resolve(BUILD_DIR, OCCT_DIR_NAME);

const LIBREDWG_DIR_NAME = "libredwg";
const LIBREDWG_DIR = path.resolve(BUILD_DIR, LIBREDWG_DIR_NAME);
const LIBREDWG_VERSION = "0.13.3";

/**
 * Due to a WebXR error, we need to use --skipLibCheck
 */
async function fixEmscripten() {
    const file = path.resolve(EMSDK_DIR, "upstream/emscripten/tools/emscripten.py");
    let contents = fs.readFileSync(file, "utf8");
    contents = contents.replace(
        `cmd = tsc + ['--outFile', tsc_output_file, '--declaration', '--emitDeclarationOnly', '--allowJs', js_doc_file]`,
        `cmd = tsc + ['--outFile', tsc_output_file, '--declaration', '--skipLibCheck', '--emitDeclarationOnly', '--allowJs', js_doc_file]`,
    );
    fs.writeFileSync(file, contents, "utf8");

    console.log(`Fixed emscripten.py`);
}

/**
 * LibreDWG stamps its version into a 999 comment at the top of every DXF it writes, and
 * derives that version with `git describe`. Run from a build directory inside this repo,
 * that describes DraftWorks rather than LibreDWG, so every converted drawing gets
 * labelled with an unrelated commit hash - misleading to anyone later reading the file to
 * work out what produced it.
 *
 * LibreDWG does read a .version file in preference to git, but it tests for it with a
 * relative path, which CMake resolves against the build directory rather than the source
 * tree, so the file alone is never found. Anchoring that test to the source directory
 * makes the pin take effect.
 */
async function pinLibreDwgVersion() {
    fs.writeFileSync(path.resolve(LIBREDWG_DIR, ".version"), LIBREDWG_VERSION, "utf8");

    const file = path.resolve(LIBREDWG_DIR, "CMakeLists.txt");
    let contents = fs.readFileSync(file, "utf8");
    contents = contents.replace(
        `if (EXISTS ".version")\n  file(READ .version NL_PACKAGE_VERSION)`,
        `if (EXISTS "\${CMAKE_CURRENT_SOURCE_DIR}/.version")\n  file(READ "\${CMAKE_CURRENT_SOURCE_DIR}/.version" NL_PACKAGE_VERSION)`,
    );
    fs.writeFileSync(file, contents, "utf8");

    console.log(`Pinned libredwg version to ${LIBREDWG_VERSION}`);
}

/**
 * Corrects MTEXT's DXF group codes in LibreDWG's field table.
 *
 * 0.13.3 has `rect_width` and `text_height` both claiming code 40, and `rect_height`
 * claiming 41. The DXF specification assigns 40 to the text height, 41 to the reference
 * rectangle width and 46 to its height, so a lookup by code 40 finds `rect_width` first
 * and an MTEXT's text height is written into the wrong field on the way in - which is the
 * path DWG export takes, so exported text comes out sized 0. Upstream fixed exactly these
 * three numbers after 0.13.3; this is that fix, no more.
 *
 * dynapi.c is generated from dwg.spec by src/gen-dynapi.pl, but the build compiles the
 * checked-in file and only regenerates it through the separate `regen-dynapi` target, so
 * patching it here holds. Drop this once LIBREDWG_VERSION passes 0.13.4.
 */
async function fixLibreDwgMTextCodes() {
    const file = path.resolve(LIBREDWG_DIR, "src/dynapi.c");
    let contents = fs.readFileSync(file, "utf8");

    // Keyed on the struct offset, which names the field and the entity together, so
    // neither the identically named fields on other entities nor the shared code 40 can
    // be hit by accident. text_height is listed although it does not move, so that a
    // version where it has shifted is caught here rather than silently mis-parsed.
    const corrections = [
        ["rect_height", 41, 46],
        ["rect_width", 40, 41],
        ["text_height", 40, 40],
    ];

    for (const [field, from, to] of corrections) {
        const entry = (code) => `OFF (struct _dwg_entity_MTEXT, ${field}),\n    0,0,0, ${code} }`;

        // Setup re-runs over an existing checkout, so a field already corrected is the
        // expected state, not a failure.
        if (from !== to && contents.includes(entry(to))) continue;

        if (!contents.includes(entry(from))) {
            throw new Error(
                `libredwg ${LIBREDWG_VERSION}: MTEXT.${field} is not at DXF code ${from} ` +
                    `in src/dynapi.c. Check whether this patch is still needed before removing it.`,
            );
        }
        contents = contents.replace(entry(from), entry(to));
    }

    fs.writeFileSync(file, contents, "utf8");

    console.log(`Corrected libredwg MTEXT DXF codes`);
}

/**
 * Stops LibreDWG truncating object handles to 16 bits.
 *
 * 0.13.3's `bit_read_H` masks every handle in a pre-R2018 drawing with 0xFFFF, under a
 * comment saying it caps them at 32 bits. Any drawing whose handles go past 65535 - which
 * a working drawing reaches through ordinary editing - then has unrelated objects sharing
 * a handle, so blocks resolve to dimensions and layers to lines. The DXF writer gives up
 * at the first block that makes no sense, before it reaches the ENTITIES section, and the
 * drawing arrives empty.
 *
 * The length check above it has a second fault that only shows up here: it measures a
 * pointer to decide that a handle fits in 8 bytes, and a pointer is 4 bytes in wasm32.
 *
 * Upstream has corrected both since 0.13.3; this is that fix. Drop it once
 * LIBREDWG_VERSION moves to a release whose `bit_read_H` has neither.
 */
async function fixLibreDwgHandleWidth() {
    const file = path.resolve(LIBREDWG_DIR, "src/bits.c");
    const contents = fs.readFileSync(file, "utf8");

    const start = contents.indexOf("\nbit_read_H (");
    const end = contents.indexOf("\n}\n", start);
    const original = start < 0 || end < 0 ? "" : contents.slice(start, end);

    const patched = original
        .replaceAll("sizeof (BITCODE_RC *)", "sizeof (u.c)")
        .replace(/handle->value = htole64 \(u\.v\);\n.*R_2018.*\n.*0xFFFF;.*/, "handle->value = u.v;");

    // Checked on the result rather than on what was replaced, because setup re-runs over
    // a checkout that is already patched.
    if (!patched.includes("handle->value = u.v;") || !patched.includes("sizeof (u.c)")) {
        throw new Error(
            `libredwg ${LIBREDWG_VERSION}: bit_read_H in src/bits.c is not as expected. ` +
                `Check whether this patch is still needed before removing it.`,
        );
    }

    fs.writeFileSync(file, contents.slice(0, start) + patched + contents.slice(end), "utf8");

    console.log(`Corrected libredwg handle width`);
}

const libs = [
    {
        name: "emscripten",
        url: "https://github.com/emscripten-core/emsdk.git",
        tag: "5.0.7",
        dir: EMSDK_DIR,
        actions: [fixEmscripten],
        commands: [
            `${EMSDK_DIR}/emsdk install latest`,
            `${EMSDK_DIR}/emsdk activate --embedded latest`,
            `cd ${EMSDK_DIR}/upstream/emscripten && npm i`,
        ],
    },
    {
        name: "occt",
        url: "https://github.com/Open-Cascade-SAS/OCCT.git",
        tag: "V8_0_0",
        dir: OCCT_DIR,
        actions: [],
        commands: [],
    },
    {
        name: "libredwg",
        url: "https://github.com/LibreDWG/libredwg.git",
        tag: "0.13.3",
        dir: LIBREDWG_DIR,
        actions: [pinLibreDwgVersion, fixLibreDwgMTextCodes, fixLibreDwgHandleWidth],
        commands: [],
    },
];

async function setupLibs() {
    for (const lib of libs) {
        await cloneLibIfNotExists(lib);

        console.log(`Seting up ${lib.name}...`);

        for (const command of lib.commands) {
            await execAsync(command);
        }
        for (const action of lib.actions) {
            await action();
        }
    }
}

async function cloneLibIfNotExists(lib) {
    if (!fs.existsSync(lib.dir)) {
        console.log(`Cloning ${lib.name}...`);
        await execAsync(`git clone --depth=1 -b ${lib.tag} ${lib.url} ${lib.dir}`);

        if (!fs.existsSync(lib.dir)) {
            console.error(`Failed to clone ${lib.name}`);
            process.exit(1);
        }
    }
}

function main() {
    if (!fs.existsSync(BUILD_DIR)) {
        fs.mkdirSync(BUILD_DIR);
    }

    setupLibs()
        .then((_e) => {
            console.log("Setup complete");
        })
        .catch((err) => {
            console.error(err);
        });
}

main();
