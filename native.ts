/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Runs in Discord's main process (full Node). Loads the chosen local speech model through
// sherpa-onnx-node and transcribes 16 kHz mono Float32 audio sent from the renderer.
// Audio never leaves the machine.

import { IpcMainInvokeEvent, net } from "electron";
import { existsSync } from "fs";
import * as os from "os";
import { join } from "path";

// Folder names must match setup.mjs.
const MODELS = {
    peel: {
        name: "Peel Listen 1",
        dir: "peel-listen-1-71mb",
        // It skips words past 30 s, so longer notes are cut into pieces.
        splits: true,
        // Small enough that more threads only slow it down, and it never starves Discord.
        maxThreads: 2,
        lowPriority: false,
        config: { modelType: "transducer" },
        decoding: { decodingMethod: "modified_beam_search", maxActivePaths: 4 },
    },
    parakeet: {
        name: "Parakeet TDT 0.6B v2",
        dir: "parakeet-tdt-0.6b-v2-int8",
        splits: false,
        maxThreads: 32,
        lowPriority: true,
        config: { modelType: "nemo_transducer" },
        decoding: {},
    },
    // Any transducer the user picked. setup.mjs checks that it loads before installing it.
    custom: {
        name: "Your own model",
        dir: "custom",
        splits: true,
        maxThreads: 32,
        lowPriority: true,
        // Empty: the engine reads the type from the model file.
        config: { modelType: "" },
        decoding: {},
    },
};
export type ModelId = keyof typeof MODELS;

const getModel = (id: ModelId) => MODELS[id];
const MODEL_FILES = ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"];
const SAMPLE_RATE = 16000;
const MAX_SECONDS = 15 * 60;

export interface TranscribeOptions {
    /** Falls back to any installed model when this one is not installed. */
    model?: ModelId;
    threads?: number;
    /** 0 = never unload while Discord is running */
    idleMinutes?: number;
}

export type TranscribeResult =
    | { ok: true; text: string; }
    | { ok: false; code: "NOT_SETUP" | "BAD_AUDIO" | "FAILED"; error: string; };

function getDataDir(): string {
    // patcher.ts sets DATA_DIR to <userData>/../Vencord for both Discord Desktop and Vesktop
    const base = process.env.DATA_DIR || join(process.env.APPDATA || "", "Vencord");
    return join(base, "voiceTranscribe");
}

function runtimeModulePath() {
    return join(getDataDir(), "runtime", "node_modules", "sherpa-onnx-node");
}

function modelPath(id: ModelId) {
    return join(getDataDir(), "models", getModel(id).dir);
}

const missingFiles = (id: ModelId) => MODEL_FILES.filter(file => !existsSync(join(modelPath(id), file)));

/** The chosen model, or another installed one, so having a single model needs no setting. */
function pickModel(wanted?: ModelId): ModelId {
    const chosen = wanted && Object.hasOwn(MODELS, wanted) ? wanted : "peel";
    if (!missingFiles(chosen).length) return chosen;
    return (Object.keys(MODELS) as ModelId[]).find(id => !missingFiles(id).length) ?? chosen;
}

let sherpa: any = null;
let recognizer: any = null;
let recognizerModel: ModelId | undefined;
let loading: Promise<any> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let queue: Promise<unknown> = Promise.resolve();

/**
 * A big model's worker threads live in Discord's main process and can take every core,
 * which starves Discord's window process and makes it freeze. While the model is busy,
 * drop the main process to below-normal priority so Discord's window always gets the
 * CPU first, then put it back when the work is done.
 */
let busyCount = 0;
let savedPriority: number | undefined;

async function lowPriority<T>(model: ModelId, work: () => Promise<T>): Promise<T> {
    if (!getModel(model).lowPriority) return work();

    if (busyCount++ === 0) {
        try {
            savedPriority = os.getPriority(0);
            os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);
        } catch {
            savedPriority = undefined;
        }
    }
    try {
        return await work();
    } finally {
        if (--busyCount === 0 && savedPriority !== undefined) {
            try {
                os.setPriority(0, savedPriority);
            } catch { }
        }
    }
}

/** Never use every core: leave two for Discord and the rest of Windows. */
function clampThreads(threads: number) {
    const cores = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
    const wanted = Math.min(Math.max(Math.trunc(threads) || 6, 1), 32);
    return Math.max(1, Math.min(wanted, cores - 2));
}

function loadModule(): any {
    if (!sherpa) {
        // Dynamic absolute require: the module lives in the plugin's data dir, not in dist/
        sherpa = require(runtimeModulePath());
    }
    return sherpa;
}

function disposeRecognizer() {
    if (!recognizer) return;
    try {
        recognizer.free?.();
    } catch { }
    recognizer = null;
}

function scheduleIdleUnload(minutes: number) {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = undefined;

    if (!(minutes > 0)) {
        // Explicit "keep loaded" - drop any previously scheduled unload, and don't keep
        // the Node event loop alive just for this timer.
        return;
    }

    const ms = Math.min(Math.max(minutes, 0.5), 240) * 60_000;
    // Goes through the queue, so it never frees the model mid-transcription.
    idleTimer = setTimeout(() => void unload(), ms);
    (idleTimer as any).unref?.();
}

/**
 * Loads the model off the main thread (createAsync), so Discord doesn't freeze for the
 * ~2.5 s load. Callers that arrive while it is loading share the same load.
 */
function getOrCreateRecognizer(threads: number, modelId: ModelId): Promise<any> {
    if (recognizer) return Promise.resolve(recognizer);
    if (loading) return loading;

    const s = loadModule();
    const model = modelPath(modelId);
    const { config: modelConfig, decoding } = getModel(modelId);
    const n = Math.min(clampThreads(threads), getModel(modelId).maxThreads);

    const config = {
        featConfig: {
            sampleRate: SAMPLE_RATE,
            featureDim: 80,
        },
        modelConfig: {
            transducer: {
                encoder: join(model, "encoder.int8.onnx"),
                decoder: join(model, "decoder.int8.onnx"),
                joiner: join(model, "joiner.int8.onnx"),
            },
            tokens: join(model, "tokens.txt"),
            numThreads: n,
            provider: "cpu",
            debug: 0,
            ...modelConfig,
        },
        ...decoding,
    };

    const create: Promise<any> = typeof s.OfflineRecognizer.createAsync === "function"
        ? s.OfflineRecognizer.createAsync(config)
        : Promise.resolve().then(() => new s.OfflineRecognizer(config));

    loading = lowPriority(modelId, () => create)
        .then(rec => {
            recognizer = rec;
            recognizerModel = modelId;
            return rec;
        })
        .finally(() => {
            loading = null;
        });

    return loading;
}

/** Called from the renderer to show setup state in the UI. */
export function getStatus(_?: IpcMainInvokeEvent, model?: ModelId) {
    const dir = getDataDir();
    const missing: string[] = [];

    if (!existsSync(runtimeModulePath())) missing.push("runtime/sherpa-onnx-node");
    const used = pickModel(model);
    missing.push(...missingFiles(used).map(file => `model/${file}`));

    return {
        ready: missing.length === 0,
        missing,
        model: getModel(used).name,
        dataDir: dir,
        loaded: recognizer != null,
    };
}

const ALLOWED_CDN_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const MAX_AUDIO_BYTES = 30 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 60_000;

/**
 * Download a voice-note attachment once, from the main process.
 * - Uses Electron's net stack (same session/cookies/UA as the client) instead of renderer
 *   fetch, which is subject to Discord's page CSP.
 * - Only allows Discord's own attachment CDN hosts: the renderer must never be able to
 *   make this function fetch arbitrary URLs.
 */
export async function fetchAudio(_: IpcMainInvokeEvent, url: string): Promise<{ ok: true; bytes: Uint8Array; } | { ok: false; error: string; }> {
    try {
        if (typeof url !== "string" || url.length > 2048) return { ok: false, error: "Invalid attachment URL." };

        let parsed: URL;
        try {
            parsed = new URL(url);
        } catch {
            return { ok: false, error: "Invalid attachment URL." };
        }
        if (parsed.protocol !== "https:" || !ALLOWED_CDN_HOSTS.has(parsed.hostname)) {
            return { ok: false, error: "Refusing to fetch a non-Discord URL." };
        }

        // Electron's net.fetch keeps the client's session, cookies and UA; fall back to Node's
        // fetch if a given Electron build doesn't expose net.
        const doFetch: (input: string, init?: RequestInit) => Promise<Response> =
            typeof net?.fetch === "function" ? net.fetch.bind(net) : fetch;
        const res = await doFetch(parsed.toString(), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (!res.ok) {
            return { ok: false, error: `Couldn't download the voice note (HTTP ${res.status}). Scroll the chat to refresh the link, then retry.` };
        }

        const buf = await res.arrayBuffer();
        if (buf.byteLength === 0) return { ok: false, error: "Voice note download was empty." };
        if (buf.byteLength > MAX_AUDIO_BYTES) return { ok: false, error: "Voice note is too large." };

        return { ok: true, bytes: new Uint8Array(buf) };
    } catch (err) {
        if ((err as Error)?.name === "TimeoutError") return { ok: false, error: "Downloading the voice note timed out." };
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}

/**
 * Starts loading the model in the background while the renderer is still downloading and
 * decoding the audio, so the load overlaps that work instead of coming after it.
 */
export function warmUp(_: IpcMainInvokeEvent, threads?: number, idleMinutes?: number, model?: ModelId) {
    if (recognizer || loading) return { ok: true as const };
    if (!getStatus(_, model).ready) return { ok: false as const };

    scheduleIdleUnload(idleMinutes ?? 5);
    getOrCreateRecognizer(threads ?? 6, pickModel(model)).catch(() => { });
    return { ok: true as const };
}

/**
 * Unload the model immediately (frees RAM). Goes through the same queue as transcribe(),
 * so it never frees the model in the middle of a running transcription.
 */
export function unload() {
    const run = async () => {
        // Let a model that is still loading finish, then free it.
        if (loading) await loading.catch(() => { });
        const wasLoaded = recognizer != null;
        disposeRecognizer();
        if (idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = undefined;
        }
        return { ok: true as const, wasLoaded };
    };
    const next = queue.then(run, run);
    queue = next.catch(() => { });
    return next;
}

export function transcribe(_: IpcMainInvokeEvent, pcm: Float32Array, opts?: TranscribeOptions): Promise<TranscribeResult> {
    // Serialize all requests: one recognizer, one stream at a time
    const run = () => transcribeNow(pcm, opts);
    const next = queue.then(run, run);
    queue = next.catch(() => { });
    return next;
}

/** Cuts long audio at the quietest moment between 15 and 25 s, so words stay whole. */
function splitAudio(pcm: Float32Array): Float32Array[] {
    const pieces: Float32Array[] = [];
    const window = SAMPLE_RATE / 5;
    const longest = SAMPLE_RATE * 25;

    while (pcm.length > longest) {
        let cut = 0;
        let quietest = Infinity;
        for (let start = SAMPLE_RATE * 15; start + window <= longest; start += window / 2) {
            let energy = 0;
            for (let i = start; i < start + window; i++) energy += pcm[i] * pcm[i];
            if (energy < quietest) {
                quietest = energy;
                cut = start + window / 2;
            }
        }
        pieces.push(pcm.subarray(0, cut));
        pcm = pcm.subarray(cut);
    }
    pieces.push(pcm);

    // The model needs at least one second.
    return pieces.map(piece => {
        if (piece.length >= SAMPLE_RATE) return piece.slice();
        const padded = new Float32Array(SAMPLE_RATE);
        padded.set(piece);
        return padded;
    });
}

/** Peel Listen writes capitals and punctuation as marks: "hey <cap> peel <cap> <,>" is "Hey Peel,". */
function applyMarks(text: string) {
    const words: string[] = [];
    for (const token of text.replace(/<[^<> ]+>/g, " $& ").split(/\s+/)) {
        const last = words.length - 1;
        if (!/^<.+>$/.test(token)) {
            if (token) words.push(token);
        } else if (last >= 0) {
            if (token === "<cap>") words[last] = words[last].replace(/[a-z]/, c => c.toUpperCase());
            else if (token === "<upp>") words[last] = words[last].toUpperCase();
            else if (/^<[.,?!]>$/.test(token)) words[last] += token[1];
        }
    }
    return words.join(" ");
}

async function decode(rec: any, samples: Float32Array, model: ModelId): Promise<string> {
    const stream = rec.createStream();
    try {
        stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples });

        // decodeAsync runs on a worker thread, so Discord stays responsive while it works.
        if (typeof rec.decodeAsync === "function")
            return String((await lowPriority<any>(model, () => rec.decodeAsync(stream)))?.text ?? "");

        rec.decode(stream);
        return String(rec.getResult(stream)?.text ?? "");
    } finally {
        try {
            stream.free?.();
        } catch { }
    }
}

async function transcribeNow(pcm: Float32Array, opts?: TranscribeOptions): Promise<TranscribeResult> {
    try {
        if (!(pcm instanceof Float32Array) || pcm.length === 0) {
            return { ok: false, code: "BAD_AUDIO", error: "No audio was provided." };
        }
        if (pcm.length > SAMPLE_RATE * MAX_SECONDS) {
            return { ok: false, code: "BAD_AUDIO", error: "Voice note is too long (max 15 minutes)." };
        }

        const status = getStatus(undefined, opts?.model);
        if (!status.ready) {
            return {
                ok: false,
                code: "NOT_SETUP",
                error: `Local speech model is not installed (missing: ${status.missing.join(", ")}). Run the plugin's setup script.`,
            };
        }

        // Silent / empty audio: don't feed the model and don't hallucinate a transcript
        if (!pcm.some(v => Math.abs(v) >= 0.004)) {
            scheduleIdleUnload(opts?.idleMinutes ?? 5);
            return { ok: true, text: "" };
        }

        // Another model may still be loaded, for example after installing or choosing a new one.
        const model = pickModel(opts?.model);
        if (loading) await loading.catch(() => { });
        if (recognizerModel !== model) disposeRecognizer();

        const rec = await getOrCreateRecognizer(opts?.threads ?? 6, model);
        scheduleIdleUnload(opts?.idleMinutes ?? 5);

        const parts: string[] = [];
        for (const piece of getModel(model).splits ? splitAudio(pcm) : [pcm]) {
            parts.push(applyMarks(await decode(rec, piece, model)));
        }
        const text = parts.filter(Boolean).join(" ");

        return { ok: true, text };
    } catch (err) {
        return {
            ok: false,
            code: "FAILED",
            error: err instanceof Error ? err.message : String(err),
        };
    }
}
