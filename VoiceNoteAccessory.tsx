/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Message } from "@vencord/discord-types";
import { React, useCallback, useEffect, useLayoutEffect, useRef } from "@webpack/common";

import { cl } from "./cl";
import { consumeSweep, getTxState, hydrate, IDLE, setTxState, subscribe } from "./store";
import { getVoiceAttachment, transcribe, VoiceAttachment } from "./transcribe";
import { useAboveReactions } from "./useAboveReactions";
import { canAnimate, collapseIntoPill, playSweep, usePillAttach, useUnderPill } from "./usePillAttach";

function TranscriptIcon() {
    return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M5 6h14M5 10h14M5 14h9M5 18h6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
            />
        </svg>
    );
}

/** Runs for every message in chat, so ordinary messages stop here without any hooks. */
export function VoiceNoteAccessory({ message }: { message: Message; }) {
    const att = getVoiceAttachment(message);
    return att && <VoiceNote key={att.id} att={att} />;
}

function VoiceNote({ att }: { att: VoiceAttachment; }) {
    const { id } = att;
    const rootRef = useRef<HTMLDivElement>(null);
    // Refs, not state: they only steer the next animation and never change what is rendered.
    const opening = useRef(false);
    const closing = useRef(false);
    const popLauncher = useRef(false);

    const state = React.useSyncExternalStore(
        useCallback(cb => subscribe(id, cb), [id]),
        () => getTxState(id)
    );
    const isOpen = state.status !== "idle";

    useEffect(() => {
        void hydrate(id);
    }, [id]);

    useAboveReactions(rootRef);
    const pillHeight = usePillAttach(rootRef, isOpen, state.status, opening);
    useUnderPill(rootRef, !isOpen, popLauncher);

    // One-shot reveal shimmer: only for the first generation of this note, ever.
    useLayoutEffect(() => {
        if (state.status !== "done" || !consumeSweep(id)) return;
        if (state.text && rootRef.current && canAnimate()) playSweep(rootRef.current);
    }, [id, state.status]);

    const onPrimary = () => {
        opening.current = true;
        const cur = getTxState(id);
        if (cur.status === "idle" && cur.cached != null) {
            setTxState(id, { status: "done", text: cur.cached });
        } else {
            void transcribe(att);
        }
    };

    const hide = async () => {
        const card = rootRef.current;
        if (closing.current) return;

        if (card && canAnimate()) {
            // Wait for the real end of the collapse instead of a guessed timer, so the
            // launcher never appears while part of the card is still showing.
            closing.current = true;
            await collapseIntoPill(card, pillHeight.current);
            closing.current = false;
            if (!card.isConnected) return;
            popLauncher.current = true;
        }

        const cur = getTxState(id);
        if (cur.status === "done") setTxState(id, cur.text ? { status: "idle", cached: cur.text } : IDLE);
    };

    if (state.status === "idle") {
        return (
            <div key="launcher" ref={rootRef} className={cl("row")}>
                <button type="button" className={cl("launch")} onClick={onPrimary}>
                    <TranscriptIcon />
                    <span>{state.cached != null ? "Show transcription" : "Transcribe"}</span>
                </button>
            </div>
        );
    }

    if (state.status === "working") {
        const label = state.stage === "fetching"
            ? "Fetching voice note…"
            : state.stage === "decoding"
                ? "Preparing audio…"
                : "Transcribing…";

        return (
            <div key="card" ref={rootRef} className={cl("card")} aria-live="polite" aria-busy="true">
                <div className={cl("body")}>
                    <span className={cl("rule", "rule-pulse")} aria-hidden="true" />
                    <div className={cl("skeleton")} aria-hidden="true">
                        <span />
                        <span />
                    </div>
                </div>
                <div className={cl("footer")}>
                    <span className={cl("badge")}>
                        <span className={cl("dot", "dot-pulse")} aria-hidden="true" />
                        {label}
                    </span>
                </div>
            </div>
        );
    }

    if (state.status === "error") {
        return (
            <div key="card" ref={rootRef} className={cl("card")} role="alert">
                <div className={cl("body")}>
                    <span className={cl("rule")} aria-hidden="true" />
                    <p className={cl("text", "text-danger")}>{state.message}</p>
                </div>
                <div className={cl("footer")}>
                    <span />
                    <button type="button" className={cl("action")} onClick={onPrimary}>
                        Retry
                    </button>
                </div>
            </div>
        );
    }

    if (!state.text) {
        return (
            <div key="card" ref={rootRef} className={cl("card")}>
                <div className={cl("body")}>
                    <span className={cl("rule")} aria-hidden="true" />
                    <p className={cl("text", "text-muted")}>No speech detected</p>
                </div>
                <div className={cl("footer")}>
                    <span />
                    <button type="button" className={cl("action")} onClick={hide}>
                        Dismiss
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div key="card" ref={rootRef} className={cl("card")} aria-live="polite">
            <div className={cl("body")}>
                <span className={cl("rule")} aria-hidden="true" />
                <p className={cl("text")}>{state.text}</p>
            </div>
            <div className={cl("footer")}>
                <span className={cl("badge")}>
                    <span className={cl("dot")} aria-hidden="true" />
                    Local · on-device
                </span>
                <button type="button" className={cl("action")} onClick={hide}>
                    Hide
                </button>
            </div>
        </div>
    );
}
