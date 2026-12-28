/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DataStore } from "@api/index";

export type TxStage = "fetching" | "decoding" | "transcribing";

export type TxState =
    | { status: "idle"; cached?: string; }
    | { status: "working"; stage: TxStage; }
    | { status: "done"; text: string; }
    | { status: "error"; message: string; };

export const IDLE: TxState = { status: "idle" };

const states = new Map<string, TxState>();
const listeners = new Map<string, Set<() => void>>();

// Cache keys are keyed by attachment id: the attachment id is unique per voice note and
// stays the same across restarts, accounts and message re-renders.
export const textKey = (attId: string) => `voiceTranscribe:text:${attId}`;
export const audioKey = (attId: string) => `voiceTranscribe:audio:${attId}`;

const CACHE_VERSION_KEY = "voiceTranscribe:cacheVersion";
const CACHE_VERSION = 3;
const sweepKey = (attId: string) => `voiceTranscribe:sweep:${attId}`;
const pendingSweeps = new Set<string>();

/**
 * Called after a note is transcribed for the first time. Returns true only once per
 * note, ever - the reveal shimmer never replays on Show or after a restart.
 */
export async function claimSweep(attId: string): Promise<boolean> {
    try {
        if (await DataStore.get<boolean>(sweepKey(attId))) return false;
        await DataStore.set(sweepKey(attId), true);
    } catch {
        // IndexedDB unavailable - still play once per session
    }

    pendingSweeps.add(attId);
    return true;
}

/** True exactly once for each freshly generated transcript. */
export function consumeSweep(attId: string): boolean {
    return pendingSweeps.delete(attId);
}

/** Drop transcripts and audio from older cache layouts, once per version. */
export async function purgeStaleCache() {
    try {
        if (await DataStore.get<number>(CACHE_VERSION_KEY) === CACHE_VERSION) return;

        await DataStore.delMany((await DataStore.keys<string>()).filter(isOurs));
        await DataStore.set(CACHE_VERSION_KEY, CACHE_VERSION);

        states.clear();
        pendingSweeps.clear();
        notifyAll();
    } catch {
        // IndexedDB unavailable - nothing to purge
    }
}

const isOurs = (key: unknown): key is string =>
    typeof key === "string" && key.startsWith("voiceTranscribe:") && key !== CACHE_VERSION_KEY;

function notifyAll() {
    listeners.forEach(set => set.forEach(listener => listener()));
}

export interface CacheStats {
    transcripts: number;
    audioFiles: number;
    audioBytes: number;
}

/** Counts what is saved on disk, for the settings page. */
export async function getCacheStats(): Promise<CacheStats> {
    const keys = (await DataStore.keys<string>()).filter(isOurs);
    const audio = keys.filter(k => k.startsWith("voiceTranscribe:audio:"));
    const blobs = await DataStore.getMany<ArrayBuffer>(audio);
    return {
        transcripts: keys.filter(k => k.startsWith("voiceTranscribe:text:")).length,
        audioFiles: audio.length,
        audioBytes: blobs.reduce((n, b) => n + (b instanceof ArrayBuffer ? b.byteLength : 0), 0),
    };
}

/** Deletes every saved transcript and audio file. Notes being transcribed right now keep going. */
export async function clearAllCache() {
    const keys = (await DataStore.keys<string>()).filter(isOurs);
    await DataStore.delMany(keys);

    for (const [id, state] of states) {
        if (state.status !== "working") states.delete(id);
    }
    pendingSweeps.clear();
    notifyAll();
    return keys.length;
}

/** Deletes only the saved audio. Transcripts stay, so nothing on screen changes. */
export async function clearAudioCache() {
    const keys = (await DataStore.keys<string>()).filter(k => isOurs(k) && k.startsWith("voiceTranscribe:audio:"));
    await DataStore.delMany(keys);
    return keys.length;
}

export function getTxState(id: string): TxState {
    return states.get(id) ?? IDLE;
}

/** The finished transcript of a note, whether it is showing or hidden. */
export function getTranscript(id: string): string | undefined {
    const state = getTxState(id);
    if (state.status === "done") return state.text;
    if (state.status === "idle") return state.cached;
}

export function setTxState(id: string, state: TxState) {
    states.set(id, state);
    listeners.get(id)?.forEach(listener => listener());
}

export function subscribe(id: string, listener: () => void): () => void {
    let set = listeners.get(id);
    if (!set) listeners.set(id, set = new Set());
    set.add(listener);
    return () => {
        set!.delete(listener);
        if (!set!.size) listeners.delete(id);
    };
}

/** Look up a cached transcript for a note without running anything. */
export async function hydrate(attId: string) {
    const current = getTxState(attId);
    if (current.status !== "idle" || current.cached != null) return;

    try {
        const text = await DataStore.get<string>(textKey(attId));
        if (typeof text !== "string") return;

        const now = getTxState(attId);
        if (now.status === "idle") setTxState(attId, { status: "idle", cached: text });
    } catch {
        // IndexedDB unavailable - nothing to hydrate
    }
}
