/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { CopyIcon } from "@components/Icons";
import { copyToClipboard } from "@utils/clipboard";
import definePlugin from "@utils/types";

import { settings } from "./settings";
import { getTranscript, hydrate, purgeStaleCache } from "./store";
import { getVoiceAttachment } from "./transcribe";
import { VoiceNoteAccessory } from "./VoiceNoteAccessory";

export default definePlugin({
    name: "VoiceTranscribe",
    description: "Transcribe voice messages locally on your CPU, right under the message.",
    tags: ["Chat", "Voice", "Utility"],
    authors: [{ name: "local", id: 0n }],
    settings,

    async start() {
        await purgeStaleCache();
    },

    // Accessories render below the message content (next to embeds). Discord's React tree
    // does the layout, so the chat reflows by itself when the transcript appears.
    renderMessageAccessory: props =>
        props.isMessageSnapshot ? null : <VoiceNoteAccessory message={props.message} />,

    // The hover toolbar (Add Reaction / Reply / More) gets a native-looking copy button
    // for the finished transcript, mirroring Discord's Copy Message button.
    messagePopoverButton: {
        icon: CopyIcon,
        render(message) {
            const att = getVoiceAttachment(message);
            if (!att) return null;

            if (!getTranscript(att.id)) {
                // Warm the cache so the button can appear next time the toolbar renders.
                void hydrate(att.id);
                return null;
            }

            return {
                label: "Copy voice note",
                icon: CopyIcon,
                onClick: () => {
                    const latest = getTranscript(att.id);
                    if (latest) void copyToClipboard(latest);
                }
            };
        }
    },
});
