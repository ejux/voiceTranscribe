/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { useLayoutEffect, useRef } from "@webpack/common";

import { settings } from "./settings";

type ElementRef = { current: HTMLElement | null; };
type Flag = { current: boolean; };

const TRANSPARENT = new Set(["rgba(0, 0, 0, 0)", "transparent"]);
const HEIGHT_ID = "vc-vt-height";
const LAUNCHER_GAP = 4;

/**
 * Finds the voice note player that sits next to the accessory. Discord renders the
 * player as a sibling of the accessories, so look for the closest preceding block that
 * contains a player control, then walk up to the element that actually paints the pill.
 */
function findPlayer(from: HTMLElement): HTMLElement | null {
    let scope: HTMLElement | null = from;

    for (let depth = 0; depth < 3 && scope; depth++, scope = scope.parentElement) {
        let sibling = scope.previousElementSibling as HTMLElement | null;

        for (let i = 0; i < 4 && sibling; i++, sibling = sibling.previousElementSibling as HTMLElement | null) {
            const rect = sibling.getBoundingClientRect();
            if (rect.width < 140 || rect.height < 32 || rect.height > 240) continue;

            const anchor = sibling.querySelector<HTMLElement>("audio")
                ?? sibling.querySelector<HTMLElement>("button[aria-label*='play' i], button[aria-label*='pause' i]")
                ?? sibling.querySelector<HTMLElement>("button");
            if (!anchor) continue;

            for (let node: HTMLElement | null = anchor; node; node = node.parentElement) {
                const r = node.getBoundingClientRect();
                const background = getComputedStyle(node).backgroundColor;
                if (r.width >= 140 && r.height >= 32 && r.height <= 240 && !TRANSPARENT.has(background))
                    return node;

                if (node === sibling) break;
            }
        }
    }

    return null;
}

function cornerRadius(value: string, height: number) {
    return value.endsWith("%") ? `${height / 2}px` : value;
}

const heightOf = (element: HTMLElement) => element.getBoundingClientRect().height;

export function canAnimate() {
    return settings.store.animations && !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Space the launcher row takes under the pill: gap + button (1.25rem line + 6px padding). */
function launcherSpace() {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return rem * 1.25 + 6 + LAUNCHER_GAP;
}

/**
 * Slides the card to its natural height in one smooth move, without overshoot. If a slide
 * is already running it continues from wherever the card is right now. Without a fill mode
 * the card simply falls back to its natural height at the end, so there is nothing to undo.
 * Returns the natural height.
 */
function slideHeight(card: HTMLElement, from: number) {
    const running = card.getAnimations().find(animation => animation.id === HEIGHT_ID);
    if (running) {
        from = heightOf(card);
        running.cancel();
    }

    const full = heightOf(card);
    if (Math.abs(full - from) >= 1) {
        card.animate(
            [{ height: `${from}px` }, { height: `${full}px` }],
            { duration: 320, easing: "cubic-bezier(0.25, 1, 0.5, 1)", id: HEIGHT_ID }
        );
    }
    return full;
}

/** One highlight passes over the whole shape. Only moves a transform, so it never repaints. */
export function playSweep(card: HTMLElement) {
    card.animate(
        [
            { opacity: 0, transform: "translate(-57.3%, 0)", easing: "ease-out" },
            { opacity: 1, offset: 0.18, easing: "ease-out" },
            { opacity: 1, offset: 0.78, easing: "ease-out" },
            { opacity: 0, transform: "translate(139.1%, -23.1%)" }
        ],
        { duration: 620, pseudoElement: "::after" }
    );
}

/**
 * Hides the card in two quick beats: the words fade out first, then the card slides up
 * under the pill and fades as it goes. Fading the card means nothing is left peeking out
 * below the pill even if the card and pill don't line up to the pixel. Resolves when the
 * card is fully gone, so the launcher only appears after that.
 */
export function collapseIntoPill(card: HTMLElement, to: number): Promise<void> {
    // Read the height before stopping an open that is still running, so it closes from there.
    const from = heightOf(card);
    for (const animation of card.getAnimations({ subtree: true })) animation.cancel();
    card.style.pointerEvents = "none";

    for (const part of card.children) {
        part.animate(
            [
                { opacity: 1, transform: "translateY(0)" },
                { opacity: 0, transform: "translateY(-6px)" }
            ],
            { duration: 140, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" }
        );
    }

    const animation = card.animate(
        [
            { height: `${from}px`, opacity: 1, offset: 0 },
            { opacity: 1, offset: 0.55 },
            // Stop where the launcher will sit, not at the pill, so the messages below land
            // in their final spot now and don't move again when the launcher appears.
            { height: `${to + launcherSpace()}px`, opacity: 0, offset: 1 }
        ],
        { duration: 300, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "forwards" }
    );

    return animation.finished.then(() => { }, () => { });
}

/** Keeps the pill painted above our element. Returns the undo. */
function raisePlayer(player: HTMLElement) {
    const { position, zIndex } = player.style;
    if (getComputedStyle(player).position === "static") player.style.position = "relative";
    player.style.zIndex = "1";

    return () => {
        player.style.position = position;
        player.style.zIndex = zIndex;
    };
}

// Theme changes land on <html> or in <head>. One observer is shared by every open card.
const themeListeners = new Set<() => void>();
let themeObserver: MutationObserver | undefined;

function onThemeChange(listener: () => void) {
    if (!themeObserver) {
        themeObserver = new MutationObserver(() => themeListeners.forEach(notify => notify()));
        themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
        themeObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
    }
    themeListeners.add(listener);

    return () => {
        themeListeners.delete(listener);
        if (!themeListeners.size) {
            themeObserver?.disconnect();
            themeObserver = undefined;
        }
    };
}

/** Runs `sync` now, then at most once per frame whenever the pill or window changes size. */
function followPlayer(player: HTMLElement, sync: () => void) {
    let frame = 0;
    const schedule = () => {
        frame ||= requestAnimationFrame(() => {
            frame = 0;
            sync();
        });
    };

    sync();

    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(player);
    window.addEventListener("resize", schedule);

    return {
        schedule,
        stop() {
            cancelAnimationFrame(frame);
            resizeObserver.disconnect();
            window.removeEventListener("resize", schedule);
        }
    };
}

// `transitionrun` covers colour transitions, the pointer events cover instant changes.
const PAINT_EVENTS = ["transitionrun", "transitionend", "pointerenter", "pointerleave", "pointerdown", "pointerup"];

/**
 * Copies the pill's fill onto the card. While the pill is mid-transition its colour is
 * sampled every frame to stay in lockstep; the rest of the time nothing runs.
 */
function followPaint(player: HTMLElement, card: HTMLElement) {
    let frame = 0;

    const paint = () => {
        const { backgroundColor, backgroundImage } = getComputedStyle(player);
        if (card.style.backgroundColor !== backgroundColor) card.style.backgroundColor = backgroundColor;
        if (card.style.backgroundImage !== backgroundImage) card.style.backgroundImage = backgroundImage;
    };

    const loop = () => {
        paint();
        frame = player.getAnimations().some(animation => animation.playState === "running")
            ? requestAnimationFrame(loop)
            : 0;
    };

    const start = () => {
        frame ||= requestAnimationFrame(loop);
    };

    start();
    for (const event of PAINT_EVENTS) player.addEventListener(event, start);

    return {
        paint,
        stop() {
            cancelAnimationFrame(frame);
            for (const event of PAINT_EVENTS) player.removeEventListener(event, start);
        }
    };
}

/**
 * Grows the transcript card out of the voice note pill: the card is placed behind the
 * pill, starts at the pill's top edge and takes its width, radius and paint, so the pill
 * reads as the top of one continuous shape instead of a separate surface.
 *
 * `status` is what the card currently shows; when it changes, the card slides to the new
 * content's height. `opening` is set by a click and used up here, so a card that is merely
 * scrolled back into view shows up already open.
 */
export function usePillAttach(ref: ElementRef, active: boolean, status: string, opening: Flag) {
    const pillHeight = useRef(0);
    const restHeight = useRef(0);

    useLayoutEffect(() => {
        const card = ref.current;
        if (!active || !card) return;

        pillHeight.current = 0;
        restHeight.current = 0;

        const player = findPlayer(card);
        if (!player) return;

        const restorePlayer = raisePlayer(player);
        const fill = followPaint(player, card);

        const follow = followPlayer(player, () => {
            const parent = card.parentElement;
            if (!parent) return;

            const playerRect = player.getBoundingClientRect();
            if (playerRect.width < 140) return;

            card.style.width = `${Math.min(playerRect.width, parent.getBoundingClientRect().width)}px`;

            const cardRect = card.getBoundingClientRect();
            const cardStyle = getComputedStyle(card);
            const marginLeft = parseFloat(cardStyle.marginLeft) || 0;
            const marginTop = parseFloat(cardStyle.marginTop) || 0;

            card.style.marginLeft = `${marginLeft + playerRect.left - cardRect.left}px`;
            card.style.marginTop = `${marginTop + playerRect.top - cardRect.top}px`;
            card.style.paddingTop = `${Math.ceil(playerRect.height)}px`;
            card.style.borderRadius = cornerRadius(getComputedStyle(player).borderTopLeftRadius, playerRect.height);
            card.style.border = "none";
            fill.paint();

            pillHeight.current = playerRect.height;
            if (!card.getAnimations().length) restHeight.current = heightOf(card);
        });

        const stopTheme = onThemeChange(follow.schedule);
        const mutationObserver = new MutationObserver(follow.schedule);
        mutationObserver.observe(player, { attributes: true, attributeFilter: ["class", "style"] });
        if (card.parentElement) mutationObserver.observe(card.parentElement, { childList: true });

        return () => {
            follow.stop();
            fill.stop();
            stopTheme();
            mutationObserver.disconnect();
            restorePlayer();
        };
    }, [active]);

    // Runs after the effect above, before the browser paints the new content.
    const shown = useRef<string | null>(null);
    useLayoutEffect(() => {
        const card = ref.current;
        const wasShown = shown.current;
        const clicked = opening.current;
        shown.current = active ? status : null;
        opening.current = false;
        if (!active || !card) return;

        const from = wasShown == null ? pillHeight.current : restHeight.current;
        const animate = (wasShown != null || clicked) && from > 0 && canAnimate();
        if (!animate) {
            restHeight.current = heightOf(card);
            return;
        }

        restHeight.current = slideHeight(card, from);
        card.querySelector(".vc-vt-text")?.animate([{ opacity: 0 }, {}], { duration: 200, easing: "ease-out" });
    }, [active, status]);

    return pillHeight;
}

/**
 * Pins the collapsed launcher to the pill's left edge with a fixed gap underneath, so
 * it doesn't inherit Discord's attachment spacing and never sits left of the pill.
 * `pop` is set right after a card closes and makes the launcher glide out of the pill.
 */
export function useUnderPill(ref: ElementRef, active: boolean, pop: Flag) {
    useLayoutEffect(() => {
        const row = ref.current;
        if (!active || !row) return;

        if (pop.current) {
            pop.current = false;
            // No end keyframe: it lands on whatever the button's own style is, hover included.
            row.firstElementChild?.animate(
                [{ opacity: 0, transform: "translateY(-5px)" }, {}],
                { duration: 360, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
            );
        }

        const player = findPlayer(row);
        if (!player) return;

        // Keep the pill above the launcher so it slides out from underneath.
        const restorePlayer = raisePlayer(player);

        const follow = followPlayer(player, () => {
            const playerRect = player.getBoundingClientRect();
            if (playerRect.width < 140) return;

            const rowRect = row.getBoundingClientRect();
            const style = getComputedStyle(row);

            row.style.marginLeft = `${(parseFloat(style.marginLeft) || 0) + playerRect.left - rowRect.left}px`;
            row.style.marginTop = `${(parseFloat(style.marginTop) || 0) + playerRect.bottom + LAUNCHER_GAP - rowRect.top}px`;
        });

        return () => {
            follow.stop();
            restorePlayer();
        };
    }, [active]);
}
