#!/usr/bin/env node
/*
 * Installs and removes speech models for the VoiceTranscribe plugin (Windows x64, Node 22+).
 * Run "node setup.mjs help" to see the commands.
 *
 * Models and the speech engine (sherpa-onnx-node) go into
 *   %APPDATA%\Vencord\voiceTranscribe\{runtime,models}
 *
 * Nothing here touches Discord, your account, or your Vencord install. Safe to re-run;
 * existing files are skipped.
 */

import { spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const ENGINE_VERSION = "2.0.4";
// Folder names must match native.ts.
const MODELS = {
    peel: { repo: "BananaPeelLabs/peel-listen-1", from: "71mb/", dir: "peel-listen-1-71mb" },
    parakeet: { repo: "csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8", from: "", dir: "parakeet-tdt-0.6b-v2-int8" },
};
const CUSTOM = "custom";
const MODEL_FILES = ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"];

function getDataDir() {
    // Match what native.ts computes: process.env.DATA_DIR || <APPDATA>/Vencord
    if (process.env.DATA_DIR) return join(process.env.DATA_DIR, "voiceTranscribe");
    const appData = process.env.APPDATA || join(homedir(), "AppData", "Roaming");
    return join(appData, "Vencord", "voiceTranscribe");
}

const dataDir = getDataDir();
const runtimeDir = join(dataDir, "runtime");
const modelDir = name => join(dataDir, "models", MODELS[name]?.dir ?? name);

const HELP = `Commands:
  node setup.mjs peel                      Install Peel Listen 1 (71 MB, English)
  node setup.mjs parakeet                  Install Parakeet TDT 0.6B v2 (661 MB, English)
  node setup.mjs custom <owner/model>      Install a model from Hugging Face
  node setup.mjs custom <owner/model> <folder>
  node setup.mjs list                      Show what is installed
  node setup.mjs remove <peel|parakeet|custom>`;

function log(...args) { console.log("[voiceTranscribe]", ...args); }

function runNpmInstall() {
    const moduleDir = join(runtimeDir, "node_modules", "sherpa-onnx-node");
    if (existsSync(join(moduleDir, "package.json"))) {
        log("Engine already installed, skipping npm install");
        return;
    }

    mkdirSync(runtimeDir, { recursive: true });
    log(`Installing sherpa-onnx-node@${ENGINE_VERSION} into ${runtimeDir} ...`);

    const npm = process.platform === "win32" ? "npm.cmd" : "npm";
    const r = spawnSync(npm, [
        "install",
        "--prefix", runtimeDir,
        "--no-audit", "--no-fund", "--omit=dev", "--loglevel=error",
        `sherpa-onnx-node@${ENGINE_VERSION}`,
    ], { stdio: "inherit", shell: process.platform === "win32" });

    if (r.status !== 0) {
        throw new Error(`npm install failed with exit code ${r.status}`);
    }
    if (!existsSync(join(moduleDir, "package.json"))) {
        throw new Error("npm install finished but sherpa-onnx-node is missing");
    }
    log("Engine installed");
}

async function downloadFile(url, dest, expectedSize) {
    if (existsSync(dest) && statSync(dest).size === expectedSize) {
        log(`  ${dest.split(/[\\/]/).pop()} already downloaded, skipping`);
        return;
    }

    const tmp = dest + ".part";
    rmSync(tmp, { force: true });

    const res = await fetch(url, { redirect: "follow" });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`);

    const total = Number(res.headers.get("content-length")) || expectedSize || 0;
    let done = 0;
    let lastPrint = 0;

    const counter = new Transform({
        transform(chunk, _enc, cb) {
            done += chunk.length;
            const now = Date.now();
            if (now - lastPrint > 1000) {
                lastPrint = now;
                const pct = total ? ((done / total) * 100).toFixed(1) : "?";
                process.stdout.write(`\r  ${dest.split(/[\\/]/).pop()}: ${(done / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB (${pct}%)   `);
            }
            cb(null, chunk);
        },
    });

    try {
        await pipeline(Readable.fromWeb(res.body), counter, createWriteStream(tmp));
    } finally {
        process.stdout.write("\n");
    }

    if (expectedSize && statSync(tmp).size !== expectedSize) {
        throw new Error(`size mismatch for ${dest}: got ${statSync(tmp).size}, expected ${expectedSize}`);
    }
    rmSync(dest, { force: true });
    renameSync(tmp, dest);
}

async function listFiles(repo) {
    const res = await fetch(`https://huggingface.co/api/models/${repo}?blobs=true`);
    if (!res.ok) throw new Error(`Couldn't find a public model at https://huggingface.co/${repo} (HTTP ${res.status})`);
    return (await res.json()).siblings.map(s => ({ path: s.rfilename, size: s.size }));
}

const mb = bytes => `${Math.round(bytes / 1e6)} MB`;
const fileUrl = (repo, path) => `https://huggingface.co/${repo}/resolve/main/${path}`;
const isInstalled = name => MODEL_FILES.every(file => existsSync(join(modelDir(name), file)));

async function installKnown(name) {
    const { repo, from } = MODELS[name];
    const sizes = {};
    try {
        for (const f of await listFiles(repo)) sizes[f.path] = f.size;
    } catch {
        log("Couldn't fetch model metadata, will download without size check");
    }

    mkdirSync(modelDir(name), { recursive: true });
    for (const file of MODEL_FILES) {
        await downloadFile(fileUrl(repo, from + file), join(modelDir(name), file), sizes[from + file]);
    }
}

/** Finds the encoder, decoder, joiner and tokens in a repo, preferring the smaller int8 files. */
function chooseFiles(files, folder) {
    const parts = files.map(f => {
        const cut = f.path.lastIndexOf("/") + 1;
        return { ...f, folder: f.path.slice(0, cut), file: f.path.slice(cut) };
    });
    const isPart = (f, part) => part === "tokens" ? /tokens\.txt$/.test(f.file) : f.file.includes(part) && f.file.endsWith(".onnx");
    const names = ["encoder", "decoder", "joiner", "tokens"];

    const complete = [...new Set(parts.map(f => f.folder))]
        .filter(dir => names.every(part => parts.some(f => f.folder === dir && isPart(f, part))));
    const wanted = folder ? `${folder.replace(/^\/+|\/+$/g, "")}/` : complete[0];

    if (!complete.length) {
        throw new Error("This model doesn't have the files the plugin needs: encoder, decoder and joiner .onnx files, and tokens.txt, in one folder.");
    }
    if (!complete.includes(wanted) || (!folder && complete.length > 1)) {
        throw new Error(`Add one of these folders to the end of the command: ${complete.map(dir => dir.slice(0, -1) || "(top level)").join(", ")}`);
    }

    return names.map(part => {
        const matches = parts.filter(f => f.folder === wanted && isPart(f, part));
        const found = matches.find(f => f.file.includes("int8")) ?? matches[0];
        const base = found.file.replace(/\.onnx$/, "");
        if (parts.some(f => f.folder === wanted && f !== found && f.file.startsWith(base) && /(\.data|\.weights|_data)$/.test(f.file))) {
            throw new Error(`${found.file} keeps its weights in a separate file, which isn't supported. Look for an int8 version.`);
        }
        return found;
    });
}

/** Loads the model in its own process: a wrong model makes the engine quit the program it runs in. */
function checkModel(dir) {
    const code = `
        const [engine, dir] = process.argv.slice(1);
        const { OfflineRecognizer } = require(engine);
        const file = name => require("path").join(dir, name);
        const model = new OfflineRecognizer({
            featConfig: { sampleRate: 16000, featureDim: 80 },
            modelConfig: {
                transducer: { encoder: file("encoder.int8.onnx"), decoder: file("decoder.int8.onnx"), joiner: file("joiner.int8.onnx") },
                tokens: file("tokens.txt"), numThreads: 2, provider: "cpu", debug: 0, modelType: "",
            },
        });
        const stream = model.createStream();
        const samples = Float32Array.from({ length: 48000 }, (_, i) => Math.sin(i / 20) * Math.sin(i / 3000) * 0.2);
        stream.acceptWaveform({ sampleRate: 16000, samples });
        model.decode(stream);
        if (typeof model.getResult(stream).text === "string") console.log("MODEL_OK");
    `;
    const engine = join(runtimeDir, "node_modules", "sherpa-onnx-node");
    const r = spawnSync(process.execPath, ["-e", code, engine, dir], { encoding: "utf8", timeout: 180_000 });
    if (r.status === 0 && r.stdout.includes("MODEL_OK")) return;

    const reason = `${r.stderr ?? ""}`.trim().split("\n").pop();
    throw new Error(`This model doesn't work with the plugin, so it wasn't installed. Streaming models are a common cause.${reason ? `\n  Engine said: ${reason}` : ""}`);
}

async function installCustom(input, folder) {
    const repo = input?.replace(/^https?:\/\/huggingface\.co\//, "").split("/").slice(0, 2).join("/");
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? "")) throw new Error(`Give a Hugging Face model, like owner/model.\n\n${HELP}`);

    const files = chooseFiles(await listFiles(repo), folder);
    log(`Downloading ${repo} (${mb(files.reduce((sum, f) => sum + f.size, 0))})`);

    // The current custom model is only replaced once the new one is known to work.
    const temp = modelDir("custom.new");
    rmSync(temp, { recursive: true, force: true });
    mkdirSync(temp, { recursive: true });
    try {
        for (const [i, f] of files.entries()) await downloadFile(fileUrl(repo, f.path), join(temp, MODEL_FILES[i]), f.size);
        log("Checking that it works ...");
        checkModel(temp);
        removeModel(CUSTOM);
        renameSync(temp, modelDir(CUSTOM));
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

function removeModel(name) {
    try {
        rmSync(modelDir(name), { recursive: true, force: true });
    } catch {
        throw new Error("The model is in use. Click \"Unload model now\" in the plugin settings or quit Discord, then try again.");
    }
}

function listModels() {
    for (const name of [...Object.keys(MODELS), CUSTOM]) log(`${name}: ${isInstalled(name) ? "installed" : "not installed"}`);
}

async function main() {
    const [command = "peel", arg, folder] = process.argv.slice(2);
    const known = Object.hasOwn(MODELS, command);

    if (command === "list") return listModels();
    if (command === "remove") {
        if (arg !== CUSTOM && !Object.hasOwn(MODELS, arg ?? "")) throw new Error(`Say which model to remove.\n\n${HELP}`);
        removeModel(arg);
        log(`Removed ${arg}.`);
        return listModels();
    }
    if (!known && command !== CUSTOM) return console.log(HELP);

    log(`Data dir: ${dataDir}`);
    runNpmInstall();
    if (known) await installKnown(command);
    else await installCustom(arg, folder);

    log("Done.");
    listModels();
    log("If you have more than one, choose which to use under Speech model in the plugin settings.");
}

main().catch(err => {
    console.error("[voiceTranscribe] setup failed:", err.message || err);
    process.exit(1);
});
