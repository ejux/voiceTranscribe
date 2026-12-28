/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { useLayoutEffect } from "@webpack/common";

const REACTIONS = /(^|\s)reactions_/;

function isReactions(element: Element) {
    if (element.querySelector("audio, button[aria-label*='play' i], button[aria-label*='pause' i]")) return false;

    return REACTIONS.test(element.getAttribute("class") ?? "")
        || Boolean(element.querySelector('[class*="reactions_"]'));
}

/**
 * Discord appends accessories after the reaction row. When the accessory shares its
 * parent with the reactions, move it in front of them so the launcher/transcript sits
 * directly under the voice note instead of below the message's reactions.
 */
export function useAboveReactions(ref: { current: HTMLElement | null; }) {
    useLayoutEffect(() => {
        const root = ref.current;
        const parent = root?.parentElement;
        if (!root || !parent) return;

        const reactions = Array.from(parent.children).find(element => element !== root && !element.contains(root) && isReactions(element));
        if (!reactions) return;

        // Already above the reactions.
        if (reactions.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_PRECEDING) return;

        parent.insertBefore(root, reactions);
    });
}
