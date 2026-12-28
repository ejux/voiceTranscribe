/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DataStore } from "@api/index";
import { Logger } from "@utils/Logger";
import { PluginNative } from "@utils/types";

import { settings } from "./settings";
import { audioKey, claimSweep, getTxState, setTxState, textKey } from "./store";

const SAMPLE_RATE = 16000;
const logger = new Logger("VoiceTranscribe");
const Native = VencordNative.pluginHelpers.VoiceTranscribe as PluginNative<typeof import("./native")>;

export interface VoiceAttachment {
    id: string;
    url: string;
}

/** Returns the voice-message attachment of a message, if it has one. */
export function getVoiceAttachment(message: any): VoiceAttachment | null {
    const attachments = message?.attachments;
    if (!Array.isArray(attachments)) return null;

    // Only real voice messages carry a waveform; uploaded audio files don't.
    const voice = attachments.find(a => a?.url && a.id && a.waveform != null);
    return voice ? { id: String(voice.id), url: String(voice.url) } : null;
}

/** Decode any browser-supported audio (ogg/opus) to 16 kHz mono Float32. */
async function decodeTo16kMono(bytes: ArrayBuffer): Promise<Float32Array> {
    // decodeAudioData resamples to the context's own rate, and an offline context never
    // opens the speakers. It detaches the buffer, so hand it a copy.
    const decoded = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(bytes.slice(0));
    const mono = decoded.getChannelData(0).slice();

    const channels = decoded.numberOfChannels;
    if (channels > 1) {
        for (let c = 1; c < channels; c++) {
            const other = decoded.getChannelData(c);
            for (let i = 0; i < mono.length; i++) mono[i] += other[i];
        }
        for (let i = 0; i < mono.length; i++) mono[i] /= channels;
    }
    return mono;
}

/** Audio saved by an earlier attempt (or by "keep audio"), otherwise a fresh download. */
async function getAudioBytes(att: VoiceAttachment): Promise<ArrayBuffer> {
    const cached = await DataStore.get<ArrayBuffer>(audioKey(att.id));
    if (cached instanceof ArrayBuffer && cached.byteLength > 0) return cached;

    // Fetch through the main process: Discord's page CSP doesn't allow connect-src to the
    // attachment CDN, and this uses the client's own network stack.
    const res = await Native.fetchAudio(att.url);
    if (!res.ok) throw new Error(res.error);

    return res.bytes.buffer.slice(res.bytes.byteOffset, res.bytes.byteOffset + res.bytes.byteLength) as ArrayBuffer;
}

export async function transcribe(att: VoiceAttachment) {
    const current = getTxState(att.id);
    if (current.status === "working") return;

    setTxState(att.id, { status: "working", stage: "fetching" });
    let bytes: ArrayBuffer | undefined;

    try {
        // Already transcribed previously -> use the cached text, no network, no model
        const cachedText = await DataStore.get<string>(textKey(att.id));
        if (typeof cachedText === "string") {
            setTxState(att.id, { status: "done", text: cachedText });
            return;
        }

        const { model } = settings.store;
        const threads = Number(settings.store.threads) || 6;
        const idleMinutes = Number(settings.store.unloadAfterMinutes ?? 5);

        // Start loading the model now, so it loads while the audio downloads and decodes.
        void Native.warmUp(threads, idleMinutes, model).catch(() => { });

        bytes = await getAudioBytes(att);

        setTxState(att.id, { status: "working", stage: "decoding" });
        const pcm = await decodeTo16kMono(bytes);

        setTxState(att.id, { status: "working", stage: "transcribing" });
        const result = await Native.transcribe(pcm, {
            model,
            threads,
            idleMinutes,
        });

        if (!result.ok) {
            if (result.code === "NOT_SETUP") {
                throw new Error("Local speech model isn't installed yet. Run setup.mjs (see the plugin README), then try again.");
            }
            throw new Error(result.error || "Transcription failed.");
        }

        await DataStore.set(textKey(att.id), result.text);
        // The transcript is saved, so by default the audio would only take up space now.
        void (settings.store.keepAudio
            ? DataStore.set(audioKey(att.id), bytes)
            : DataStore.del(audioKey(att.id))
        ).catch(() => { });
        await claimSweep(att.id);
        setTxState(att.id, { status: "done", text: result.text });
    } catch (err) {
        logger.error("Transcription failed", err);
        // Attachment links expire, so keep what was downloaded for Retry.
        if (bytes) void DataStore.set(audioKey(att.id), bytes).catch(() => { });
        setTxState(att.id, { status: "error", message: err instanceof Error ? err.message : String(err) });
    }
}
