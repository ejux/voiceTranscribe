#!/usr/bin/env node
/*
 * One-time setup for the VoiceTranscribe plugin (Windows x64, Node 22+).
 *
 *   node setup.mjs             Peel Listen 1 (71 MB)
 *   node setup.mjs parakeet    Parakeet TDT 0.6B v2 (661 MB)
 *
 * Installs the speech engine (sherpa-onnx-node) and downloads the local model into
 *   %APPDATA%\Vencord\voiceTranscribe\{runtime,models}
 *
 * Nothing here touches Discord, your account, or your Vencord install. It only writes
 * files into the plugin's own data folder. Safe to re-run; existing files are skipped.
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
const model = MODELS[process.argv[2] ?? "peel"];
if (!model) {
    console.error(`Unknown model. Use one of: ${Object.keys(MODELS).join(", ")}`);
    process.exit(1);
}
const MODEL_FILES = ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"];

function getDataDir() {
    // Match what native.ts computes: process.env.DATA_DIR || <APPDATA>/Vencord
    if (process.env.DATA_DIR) return join(process.env.DATA_DIR, "voiceTranscribe");
    const appData = process.env.APPDATA || join(homedir(), "AppData", "Roaming");
    return join(appData, "Vencord", "voiceTranscribe");
}

const dataDir = getDataDir();
const runtimeDir = join(dataDir, "runtime");
const modelDir = join(dataDir, "models", model.dir);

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

async function downloadModel() {
    mkdirSync(modelDir, { recursive: true });

    // Ask the Hugging Face API for exact file sizes so re-runs can verify without downloading
    const api = `https://huggingface.co/api/models/${model.repo}?blobs=true`;
    const sizes = {};
    try {
        const meta = await (await fetch(api)).json();
        for (const s of meta.siblings ?? []) sizes[s.rfilename] = s.size;
    } catch {
        log("Couldn't fetch model metadata, will download without size check");
    }

    for (const file of MODEL_FILES) {
        const url = `https://huggingface.co/${model.repo}/resolve/main/${model.from}${file}`;
        await downloadFile(url, join(modelDir, file), sizes[model.from + file]);
    }
}

async function main() {
    log(`Data dir: ${dataDir}`);
    runNpmInstall();
    await downloadModel();

    log("Done.");
    log(`Model: ${modelDir}`);
    log("Restart Discord (fully quit, then reopen) so the plugin picks up the engine.");
}

main().catch(err => {
    console.error("[voiceTranscribe] setup failed:", err.message || err);
    process.exit(1);
});
