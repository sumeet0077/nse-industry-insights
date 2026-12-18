"use client";

import React, { useState } from "react";
import { Flame, TrendingUp } from "lucide-react";
import {
    DELIV_STREAK_LENGTH_CHIPS,
    DELIV_THRESHOLD_PRESETS,
    type DeliveryStreakFilterConfig,
} from "@/lib/deliveryStreak";

interface DeliveryStreakFilterBarProps {
    value: DeliveryStreakFilterConfig;
    onChange: (next: DeliveryStreakFilterConfig) => void;
    compact?: boolean;
}

/**
 * Shared filter toolbar for dynamic Delivery % threshold (>=50..65% or custom),
 * consecutive streak chips (All / 2D+ / 3D+ / 4D+ / 5D+), Vol >= 1.2x confirmation,
 * and strictly increasing (d1 < d2 < d3...) filter.
 */
export function DeliveryStreakFilterBar({ value, onChange, compact = false }: DeliveryStreakFilterBarProps) {
    const isPresetThreshold = DELIV_THRESHOLD_PRESETS.includes(
        value.threshold as (typeof DELIV_THRESHOLD_PRESETS)[number]
    );
    const [showCustomInput, setShowCustomInput] = useState(!isPresetThreshold);
    const [customDraft, setCustomDraft] = useState(String(value.threshold));

    const applyCustomThreshold = (raw: string) => {
        setCustomDraft(raw);
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= 10 && parsed <= 99) {
            onChange({ ...value, threshold: Math.round(parsed) });
        }
    };

    return (
        <div
            className={`flex flex-wrap items-center gap-2 ${
                compact ? "text-[11px]" : "text-xs"
            }`}
        >
            {/* Threshold Selector */}
            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/70 px-2 py-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mr-0.5">
                    Deliv ≥
                </span>
                {DELIV_THRESHOLD_PRESETS.map((pct) => {
                    const active = !showCustomInput && value.threshold === pct;
                    return (
                        <button
                            key={pct}
                            type="button"
                            onClick={() => {
                                setShowCustomInput(false);
                                setCustomDraft(String(pct));
                                onChange({ ...value, threshold: pct });
                            }}
                            className={`px-1.5 py-0.5 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                                active
                                    ? "bg-blue-600 text-white font-semibold shadow-sm"
                                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/80"
                            }`}
                            title={`Count consecutive sessions with Delivery % ≥ ${pct}%`}
                        >
                            {pct}%
                        </button>
                    );
                })}
                {showCustomInput || !isPresetThreshold ? (
                    <div className="inline-flex items-center gap-0.5 ml-0.5">
                        <input
                            type="number"
                            min={10}
                            max={99}
                            value={customDraft}
                            onChange={(e) => applyCustomThreshold(e.target.value)}
                            aria-label="Custom delivery threshold percentage"
                            className="w-11 bg-slate-950 border border-blue-500/60 rounded px-1 py-0.5 text-[11px] font-mono text-slate-100 text-center focus:outline-none"
                        />
                        <span className="text-[10px] text-slate-400 font-mono">%</span>
                    </div>
                ) : (
                    <button
                        type="button"
                        onClick={() => {
                            setShowCustomInput(true);
                            setCustomDraft(String(value.threshold));
                        }}
                        className="px-1.5 py-0.5 rounded text-[10px] text-slate-400 hover:text-slate-200 hover:bg-slate-800/80 transition-colors cursor-pointer"
                        title="Enter a custom daily Delivery % floor (10–99%)"
                    >
                        Custom
                    </button>
                )}
            </div>

            {/* Streak Length Pills */}
            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/70 px-1.5 py-1">
                {DELIV_STREAK_LENGTH_CHIPS.map((chip) => {
                    const active = value.minStreak === chip.key;
                    return (
                        <button
                            key={chip.key}
                            type="button"
                            onClick={() =>
                                onChange({
                                    ...value,
                                    minStreak: active && chip.key !== 0 ? 0 : chip.key,
                                })
                            }
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                                active
                                    ? "bg-cyan-600 text-white shadow-sm"
                                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/80"
                            }`}
                            title={
                                chip.key === 0
                                    ? "Show all stocks"
                                    : `Filter stocks with ≥ ${chip.key} consecutive days ≥ ${value.threshold}% delivery`
                            }
                        >
                            {chip.label}
                        </button>
                    );
                })}
            </div>

            {/* Quality Modifiers */}
            <button
                type="button"
                onClick={() => onChange({ ...value, volConfirmedOnly: !value.volConfirmedOnly })}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer ${
                    value.volConfirmedOnly
                        ? "bg-emerald-600/90 border-emerald-500 text-white shadow-sm"
                        : "bg-slate-900/70 border-slate-800 text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300"
                }`}
                title="Require ≥ 2D streak (or active streak filter) with Volume ≥ 1.2× 20D SMA — filters out dry-volume traps"
            >
                <Flame size={12} className={value.volConfirmedOnly ? "text-white" : "text-emerald-400"} />
                <span>Vol ≥ 1.2×</span>
            </button>

            <button
                type="button"
                onClick={() => onChange({ ...value, risingOnly: !value.risingOnly })}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer ${
                    value.risingOnly
                        ? "bg-violet-600/90 border-violet-500 text-white shadow-sm"
                        : "bg-slate-900/70 border-slate-800 text-slate-300 hover:border-violet-500/40 hover:text-violet-300"
                }`}
                title="Filter strictly ascending daily delivery percentages (Day 1 < Day 2 < Day 3...)"
            >
                <TrendingUp size={12} className={value.risingOnly ? "text-white" : "text-violet-400"} />
                <span>Rising (d1&lt;d2…)</span>
            </button>
        </div>
    );
}
