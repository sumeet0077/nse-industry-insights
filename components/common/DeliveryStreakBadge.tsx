"use client";

import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Flame, TrendingUp } from "lucide-react";
import type { DeliveryStreakState } from "@/lib/deliveryStreak";

interface BreakdownProps {
    state: DeliveryStreakState;
    threshold: number;
    maxRows?: number;
}

/**
 * Shared day-by-day breakdown rows reused by DeliveryStreakBadge and Recurrence52WScanner tooltip.
 */
export function DeliveryStreakBreakdownRows({ state, threshold, maxRows = 10 }: BreakdownProps) {
    if (!state.days || state.days.length === 0) return null;
    const rows = [...state.days].reverse().slice(0, maxRows);

    return (
        <div className="space-y-1 font-mono text-[10px]">
            <div className="grid grid-cols-4 gap-1 text-[9px] font-sans uppercase tracking-wider text-slate-500 pb-0.5 border-b border-slate-800/80">
                <span>Session</span>
                <span className="text-right">Deliv %</span>
                <span className="text-right">Step</span>
                <span className="text-right">Vol ×</span>
            </div>
            {rows.map((row, idx) => {
                const deltaStr =
                    row.deltaPp === null
                        ? "—"
                        : `${row.deltaPp > 0 ? "+" : ""}${row.deltaPp.toFixed(1)}`;
                const deltaColor =
                    row.deltaPp === null
                        ? "text-slate-500"
                        : row.deltaPp > 0
                        ? "text-emerald-400"
                        : row.deltaPp < 0
                        ? "text-amber-400/90"
                        : "text-slate-400";
                const dpColor =
                    row.delivPct >= threshold + 10
                        ? "text-emerald-300 font-semibold"
                        : "text-cyan-200 font-medium";
                const vsColor =
                    row.volSurge != null && row.volSurge >= 1.2
                        ? "text-emerald-400 font-semibold"
                        : row.volSurge != null && row.volSurge < 0.7
                        ? "text-amber-400/80"
                        : "text-slate-300";

                return (
                    <div key={row.date} className="grid grid-cols-4 gap-1 items-center tabular-nums">
                        <span className="text-slate-300 font-sans truncate">
                            {row.shortDate}
                            {idx === 0 && <span className="text-slate-500 ml-1 text-[9px]">(T)</span>}
                        </span>
                        <span className={`text-right ${dpColor}`}>{row.delivPct.toFixed(1)}%</span>
                        <span className={`text-right ${deltaColor}`}>{deltaStr}</span>
                        <span className={`text-right ${vsColor}`}>
                            {row.volSurge != null ? `${row.volSurge.toFixed(2)}×` : "—"}
                        </span>
                    </div>
                );
            })}
            {state.streak != null && state.streak > rows.length && (
                <div className="pt-1 text-[9px] font-sans text-slate-500 border-t border-slate-800/60">
                    Showing latest {rows.length} of {state.streak} qualifying sessions
                </div>
            )}
        </div>
    );
}

interface DeliveryStreakBadgeProps {
    state: DeliveryStreakState;
    threshold: number;
    ticker?: string;
    showSequence?: boolean;
    compact?: boolean;
}

export function DeliveryStreakBadge({
    state,
    threshold,
    ticker,
    showSequence = true,
    compact = false,
}: DeliveryStreakBadgeProps) {
    const triggerRef = useRef<HTMLDivElement>(null);
    const [coords, setCoords] = useState<{ left: number; top?: number; bottom?: number } | null>(null);

    if (state.streak === null || state.streak < 2) {
        return <span className="text-slate-600 font-mono text-xs">—</span>;
    }

    const handleMouseEnter = () => {
        const el = triggerRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const cardWidth = 296;
        const estHeight = Math.min(340, 125 + Math.min(10, state.days.length) * 20);
        const left = Math.max(12, Math.min(rect.left - 40, window.innerWidth - cardWidth - 12));
        const openUp = rect.bottom + estHeight + 12 > window.innerHeight && rect.top > estHeight;
        setCoords(
            openUp
                ? { left, bottom: window.innerHeight - rect.top + 6 }
                : { left, top: rect.bottom + 6 }
        );
    };

    const handleMouseLeave = () => {
        setCoords(null);
    };

    const pillClasses =
        state.qualityTier === "confirmed"
            ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
            : state.qualityTier === "dry"
            ? "bg-slate-800/80 text-amber-300/85 border-amber-500/35"
            : state.streak >= 5
            ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/40"
            : "bg-slate-800/85 text-slate-200 border-slate-700/80";

    const qualitySummary =
        state.qualityTier === "confirmed"
            ? { text: "Vol Confirmed (≥1.2×)", cls: "text-emerald-400" }
            : state.qualityTier === "dry"
            ? { text: "Low Vol (<0.7× SMA20)", cls: "text-amber-400" }
            : { text: "Normal Volume", cls: "text-slate-400" };

    const cleanTicker = ticker ? ticker.replace(/\.NS$/i, "") : "";

    return (
        <div
            ref={triggerRef}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            className={`inline-flex flex-col items-end justify-center leading-none cursor-default select-none ${
                compact ? "py-0" : "py-0.5"
            }`}
        >
            <span
                className={`inline-flex items-center gap-1 rounded border font-mono font-semibold tracking-tight ${
                    compact ? "px-1.5 py-0.5 text-[10px]" : "px-1.5 py-0.5 text-[11px]"
                } ${pillClasses}`}
            >
                <span>{state.badgeLabel}</span>
                {state.qualityTier === "confirmed" && (
                    <Flame size={10} className="text-emerald-300 shrink-0" aria-label="Volume confirmed" />
                )}
                {state.isFullStreakRising && (
                    <TrendingUp size={10} className="text-cyan-300 shrink-0" aria-label="Strictly rising" />
                )}
                {state.qualityTier === "dry" && !compact && (
                    <span className="font-sans text-[9px] font-medium text-amber-300/80">Low</span>
                )}
            </span>
            {showSequence && state.inlineSequence && (
                <span className="text-[10px] font-mono tabular-nums text-slate-400 mt-0.5 tracking-tight">
                    {state.inlineSequence}
                </span>
            )}

            {coords && typeof document !== "undefined" &&
                createPortal(
                    <div
                        style={{
                            position: "fixed",
                            left: `${coords.left}px`,
                            top: coords.top != null ? `${coords.top}px` : undefined,
                            bottom: coords.bottom != null ? `${coords.bottom}px` : undefined,
                            width: "296px",
                        }}
                        className="z-[9999] pointer-events-none rounded-lg border border-slate-700/90 bg-[#12121d] p-3 text-left shadow-2xl"
                    >
                        <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1.5 mb-2">
                            <span className="text-xs font-semibold text-slate-100 truncate">
                                {cleanTicker ? `${cleanTicker} · ` : ""}
                                {state.badgeLabel} (≥{threshold}%)
                            </span>
                            {state.netDeltaPp !== null && (
                                <span
                                    className={`text-[10px] font-mono font-semibold whitespace-nowrap ${
                                        state.netDeltaPp > 0
                                            ? "text-emerald-400"
                                            : state.netDeltaPp < 0
                                            ? "text-amber-400"
                                            : "text-slate-400"
                                    }`}
                                >
                                    {state.netDeltaPp > 0 ? `↗ +${state.netDeltaPp}pp` : `${state.netDeltaPp}pp`}
                                </span>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] mb-2">
                            <span className={`font-medium ${qualitySummary.cls}`}>
                                {qualitySummary.text}
                            </span>
                            {state.latestDelivSurge != null && (
                                <span className="font-mono text-slate-400">
                                    Deliv Qty: <strong className="text-slate-200">{state.latestDelivSurge.toFixed(2)}×</strong>
                                </span>
                            )}
                        </div>

                        {state.days.length > 0 ? (
                            <DeliveryStreakBreakdownRows state={state} threshold={threshold} />
                        ) : (
                            <div className="text-[11px] text-slate-400">
                                Latest Delivery:{" "}
                                <span className="font-mono text-slate-200">
                                    {state.latestDelivPct != null ? `${state.latestDelivPct.toFixed(1)}%` : "—"}
                                </span>
                            </div>
                        )}
                    </div>,
                    document.body
                )}
        </div>
    );
}
