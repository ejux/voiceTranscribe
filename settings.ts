/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { OptionType, PluginNative } from "@utils/types";
import { React, showToast, useEffect, useState } from "@webpack/common";

import { CacheStats, clearAllCache, clearAudioCache, getCacheStats } from "./store";

// This file stays .ts (no JSX), so elements are built with React.createElement.
// It must look React up at call time: Vencord only fills in React after Discord loads,
// so grabbing React.createElement while this file loads crashes all of Vencord.
const h: typeof React.createElement = (...args: any[]) => (React.createElement as any)(...args);

// Not imported from transcribe.ts: that file imports these settings.
const Native = VencordNative.pluginHelpers.VoiceTranscribe as PluginNative<typeof import("./native")>;

type Status = Awaited<ReturnType<typeof Native.getStatus>>;

function formatBytes(n: number) {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function ToolsPanel() {
    const [status, setStatus] = useState<Status | null>(null);
    const [stats, setStats] = useState<CacheStats | null>(null);
    const [busy, setBusy] = useState(false);
    const [confirmClear, setConfirmClear] = useState(false);

    const refresh = async () => {
        try {
            setStatus(await Native.getStatus(settings.store.model));
        } catch { }
        try {
            setStats(await getCacheStats());
        } catch { }
    };

    useEffect(() => {
        void refresh();
    }, []);

    // The clear button asks for a second click, then forgets after a few seconds.
    useEffect(() => {
        if (!confirmClear) return;
        const timer = setTimeout(() => setConfirmClear(false), 4000);
        return () => clearTimeout(timer);
    }, [confirmClear]);

    const run = async (work: () => Promise<void>) => {
        if (busy) return;
        setBusy(true);
        try {
            await work();
        } catch (err) {
            showToast({ text: err instanceof Error ? err.message : String(err), variant: "critical" });
        } finally {
            setBusy(false);
            await refresh();
        }
    };

    const unloadNow = () => run(async () => {
        const res = await Native.unload();
        showToast({ text: res.wasLoaded ? "Model unloaded from RAM." : "Model wasn't loaded.", variant: "success" });
    });

    const clearAudio = () => run(async () => {
        const n = await clearAudioCache();
        showToast({ text: n ? `Deleted ${n} saved audio file${n === 1 ? "" : "s"}.` : "No saved audio to delete.", variant: "success" });
    });

    const clearAll = () => {
        if (!confirmClear) {
            setConfirmClear(true);
            return;
        }
        setConfirmClear(false);
        void run(async () => {
            await clearAllCache();
            showToast({ text: "Cleared all saved transcripts and audio.", variant: "success" });
        });
    };

    let model = "Checking...";
    if (status) {
        if (!status.ready) model = `${status.model}, not installed. Run setup.mjs.`;
        else model = `${status.model}, ${status.loaded ? "loaded in RAM" : "not loaded"}`;
    }

    let cache = "Checking...";
    if (stats) {
        cache = `${stats.transcripts} transcript${stats.transcripts === 1 ? "" : "s"}, `
            + `${stats.audioFiles} audio file${stats.audioFiles === 1 ? "" : "s"} (${formatBytes(stats.audioBytes)})`;
    }

    const row = { display: "flex", flexWrap: "wrap", gap: 8 } as const;

    return h("div", { style: { display: "flex", flexDirection: "column", gap: 8 } },
        h(Paragraph, null, `Model: ${model}`),
        h(Paragraph, null, `Saved: ${cache}`),
        h("div", { style: row },
            h(Button, { size: "small", variant: "secondary", disabled: busy || !status?.loaded, onClick: unloadNow }, "Unload model now"),
            h(Button, { size: "small", variant: "secondary", disabled: busy || !stats?.audioFiles, onClick: clearAudio }, "Clear saved audio"),
            h(Button, { size: "small", variant: "dangerPrimary", disabled: busy, onClick: clearAll },
                confirmClear ? "Click again to clear everything" : "Clear all cache"),
            h(Button, { size: "small", variant: "secondary", disabled: busy, onClick: () => void refresh() }, "Refresh"),
        ),
    );
}

export const settings = definePluginSettings({
    tools: {
        type: OptionType.COMPONENT,
        component: ToolsPanel,
    },
    model: {
        type: OptionType.SELECT,
        description: "Speech model to use when more than one is installed. Run setup.mjs to install or remove models (see the README).",
        options: [
            { label: "Peel Listen 1 (71 MB)", value: "peel", default: true },
            { label: "Parakeet TDT 0.6B v2 (661 MB)", value: "parakeet" },
            { label: "My own model", value: "custom" },
        ] as const,
        onChange: () => void Native.unload().catch(() => { }),
    },
    threads: {
        type: OptionType.NUMBER,
        description: "CPU threads used for transcription (1-32). Changing it unloads the model so the next transcription uses the new number.",
        default: 6,
        isValid: (v: number) => (Number.isInteger(Number(v)) && v >= 1 && v <= 32) || "Use a whole number from 1 to 32.",
        onChange: () => void Native.unload().catch(() => { }),
    },
    unloadAfterMinutes: {
        type: OptionType.NUMBER,
        description: "Unload the model from RAM after this many idle minutes (0 = keep loaded, max 240)",
        default: 5,
        isValid: (v: number) => (v >= 0 && v <= 240) || "Use a number from 0 to 240.",
    },
    keepAudio: {
        type: OptionType.BOOLEAN,
        description: "Keep the downloaded audio after a note is transcribed. Off saves disk space; the transcript is still saved either way.",
        default: false,
    },
    animations: {
        type: OptionType.BOOLEAN,
        description: "Animate opening and closing transcripts",
        default: true,
    },
});
