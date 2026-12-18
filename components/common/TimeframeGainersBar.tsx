"use client";

import { useMemo } from "react";
import type { TimeframeGainersStat } from "@/types";
import { GAINER_TIMEFRAMES, GainerTimeframe } from "@/lib/metrics";
import { Activity, TrendingUp, X } from "lucide-react";

export interface ActiveBreadthFilter {
    type: "200sma" | "50sma" | "timeframe";
    timeframe?: GainerTimeframe;
    direction?: "gainers" | "decliners" | "above" | "below";
}

interface TimeframeGainersBarProps {
    totalStocks: number;
    above200Sma: number;
    below200Sma: number;
    pctAbove200Sma: number;
    above50Sma?: number;
    below50Sma?: number;
    valid50Sma?: number;
    unlisted50Sma?: number;
    pctAbove50Sma?: number | null;
    timeframes: Record<string, TimeframeGainersStat>;
    activeFilter: ActiveBreadthFilter | null;
    onSelectFilter: (filter: ActiveBreadthFilter | null) => void;
}

const TIMEFRAME_LABELS: Record<GainerTimeframe, string> = {
    "1D": "1 Day",
    "1W": "1 Week",
    "1M": "1 Month",
    "3M": "3 Months",
    "6M": "6 Months",
    "YTD": "YTD",
    "1Y": "1 Year",
};

export function TimeframeGainersBar({
    totalStocks,
    above200Sma,
    below200Sma,
    pctAbove200Sma,
    above50Sma = 0,
    below50Sma = 0,
    valid50Sma = 0,
    unlisted50Sma = 0,
    pctAbove50Sma = null,
    timeframes,
    activeFilter,
    onSelectFilter,
}: TimeframeGainersBarProps) {
    const is200SmaActive = activeFilter?.type === "200sma";
    const is50SmaActive = activeFilter?.type === "50sma";

    const getFilterLabel = useMemo(() => {
        if (!activeFilter) return "";
        if (activeFilter.type === "200sma") {
            return `Stocks > 200 SMA (${above200Sma} stocks)`;
        }
        if (activeFilter.type === "50sma") {
            return `Stocks > 50 SMA (${above50Sma} stocks)`;
        }
        if (activeFilter.type === "timeframe" && activeFilter.timeframe) {
            const stat = timeframes[activeFilter.timeframe];
            const label = TIMEFRAME_LABELS[activeFilter.timeframe];
            return `${label} Gainers (${stat?.gained ?? 0} stocks)`;
        }
        return "";
    }, [activeFilter, above200Sma, above50Sma, timeframes]);

    return (
        <div className="bg-[#111118] border border-[#1e1e2e] rounded-lg p-3 mb-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2">
                    <Activity size={15} className="text-blue-400" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                        Constituent Participation & Breadth
                    </h3>
                    <span className="text-[11px] text-slate-500">
                        (Click card to filter constituent list)
                    </span>
                </div>

                {activeFilter && (
                    <div className="flex items-center gap-2 bg-blue-500/10 border border-blue-500/30 px-2.5 py-1 rounded-md text-xs text-blue-300">
                        <span className="font-medium">Filter: <strong>{getFilterLabel}</strong></span>
                        <button
                            onClick={() => onSelectFilter(null)}
                            className="p-0.5 hover:bg-blue-500/20 rounded text-blue-400 hover:text-white transition-colors"
                            title="Clear filter and show all"
                        >
                            <X size={13} />
                        </button>
                    </div>
                )}
            </div>

            {/* Horizontal Grid of 9 Cards: >200 SMA, >50 SMA + 7 Timeframes (1D to 1Y) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 xl:grid-cols-9 gap-2">
                {/* 1. > 200 SMA Card */}
                <button
                    type="button"
                    aria-pressed={is200SmaActive}
                    onClick={() => {
                        if (is200SmaActive) onSelectFilter(null);
                        else onSelectFilter({ type: "200sma", direction: "above" });
                    }}
                    className={`flex flex-col p-2 rounded-md border text-left transition-all cursor-pointer ${
                        is200SmaActive
                            ? "bg-blue-950/40 border-blue-500 ring-1 ring-blue-500/50"
                            : "bg-[#0d0d14] border-slate-800 hover:border-slate-700 hover:bg-slate-900/50"
                    }`}
                >
                    <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-tight">
                        &gt; 200 SMA
                    </span>
                    <div className="flex items-baseline justify-between gap-1 mt-1 mb-1.5 min-w-0">
                        <span className={`text-sm font-bold font-mono whitespace-nowrap ${
                            pctAbove200Sma >= 50 ? "text-emerald-400" : "text-red-400"
                        }`}>
                            {pctAbove200Sma.toFixed(1)}%
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap shrink-0">
                            {above200Sma}/{totalStocks}
                        </span>
                    </div>

                    {/* Mini Participation Bar */}
                    <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden flex">
                        <div
                            className="h-full bg-emerald-500 transition-all duration-300"
                            style={{ width: `${totalStocks > 0 ? (above200Sma / totalStocks) * 100 : 0}%` }}
                            title={`Above 200 SMA: ${above200Sma}`}
                        />
                        <div
                            className="h-full bg-red-500 transition-all duration-300"
                            style={{ width: `${totalStocks > 0 ? (below200Sma / totalStocks) * 100 : 0}%` }}
                            title={`Below 200 SMA: ${below200Sma}`}
                        />
                    </div>
                    <span className="text-[9px] text-slate-500 mt-1 truncate">
                        {above200Sma} Above · {below200Sma} Below
                    </span>
                </button>

                {/* 2. > 50 SMA Card */}
                <button
                    type="button"
                    aria-pressed={is50SmaActive}
                    disabled={valid50Sma === 0}
                    onClick={() => {
                        if (is50SmaActive) onSelectFilter(null);
                        else onSelectFilter({ type: "50sma", direction: "above" });
                    }}
                    className={`flex flex-col p-2 rounded-md border text-left transition-all ${
                        valid50Sma === 0 ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
                    } ${
                        is50SmaActive
                            ? "bg-blue-950/40 border-blue-500 ring-1 ring-blue-500/50"
                            : "bg-[#0d0d14] border-slate-800 hover:border-slate-700 hover:bg-slate-900/50"
                    }`}
                >
                    <div className="flex items-center justify-between gap-1 min-w-0">
                        <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-tight whitespace-nowrap truncate">
                            &gt; 50 SMA
                        </span>
                        {unlisted50Sma > 0 && (
                            <span
                                className="text-[8.5px] px-1 py-0.5 leading-none rounded bg-amber-500/10 text-amber-300 font-mono whitespace-nowrap shrink-0"
                                title={`${unlisted50Sma} IPO stock(s) unseasoned for 50 SMA (excluded from denominator)`}
                            >
                                +{unlisted50Sma} IPO
                            </span>
                        )}
                    </div>
                    <div className="flex items-baseline justify-between gap-1 mt-1 mb-1.5 min-w-0">
                        <span className={`text-sm font-bold font-mono whitespace-nowrap ${
                            pctAbove50Sma === null
                                ? "text-slate-400"
                                : pctAbove50Sma >= 50
                                    ? "text-emerald-400"
                                    : "text-red-400"
                        }`}>
                            {pctAbove50Sma !== null ? `${pctAbove50Sma.toFixed(1)}%` : "—"}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap shrink-0">
                            {above50Sma}/{valid50Sma}
                        </span>
                    </div>

                    {/* Mini Participation Bar */}
                    <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden flex">
                        <div
                            className="h-full bg-emerald-500 transition-all duration-300"
                            style={{ width: `${valid50Sma > 0 ? (above50Sma / valid50Sma) * 100 : 0}%` }}
                            title={`Above 50 SMA: ${above50Sma}`}
                        />
                        <div
                            className="h-full bg-red-500 transition-all duration-300"
                            style={{ width: `${valid50Sma > 0 ? (below50Sma / valid50Sma) * 100 : 0}%` }}
                            title={`Below 50 SMA: ${below50Sma}`}
                        />
                    </div>
                    <span className="text-[9px] text-slate-500 mt-1 truncate">
                        {above50Sma} Above · {below50Sma} Below
                    </span>
                </button>

                {/* 3 to 9. Timeframe Gainers Cards */}
                {GAINER_TIMEFRAMES.map((tf) => {
                    const stat = timeframes[tf] || {
                        gained: 0,
                        declined: 0,
                        flat: 0,
                        total: 0,
                        unlisted: 0,
                        pct: 0,
                    };
                    const isTfActive = activeFilter?.type === "timeframe" && activeFilter.timeframe === tf;
                    const label = TIMEFRAME_LABELS[tf];

                    const gainerPct = stat.total > 0 ? (stat.gained / stat.total) * 100 : 0;
                    const declinerPct = stat.total > 0 ? (stat.declined / stat.total) * 100 : 0;

                    return (
                        <button
                            key={tf}
                            type="button"
                            aria-pressed={isTfActive}
                            onClick={() => {
                                if (isTfActive) onSelectFilter(null);
                                else onSelectFilter({ type: "timeframe", timeframe: tf, direction: "gainers" });
                            }}
                            className={`flex flex-col p-2 rounded-md border text-left transition-all cursor-pointer ${
                                isTfActive
                                    ? "bg-blue-950/40 border-blue-500 ring-1 ring-blue-500/50"
                                    : "bg-[#0d0d14] border-slate-800 hover:border-slate-700 hover:bg-slate-900/50"
                            }`}
                        >
                            <div className="flex items-center justify-between gap-1 min-w-0">
                                <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-tight whitespace-nowrap truncate">
                                    {label}
                                </span>
                                {stat.unlisted > 0 && (
                                    <span 
                                        className="text-[8.5px] px-1 py-0.5 leading-none rounded bg-amber-500/10 text-amber-300 font-mono whitespace-nowrap shrink-0"
                                        title={`${stat.unlisted} IPO stock(s) unseasoned for ${label} (excluded from denominator)`}
                                    >
                                        +{stat.unlisted} IPO
                                    </span>
                                )}
                            </div>

                            <div className="flex items-baseline justify-between gap-1 mt-1 mb-1.5 min-w-0">
                                <span className={`text-sm font-bold font-mono whitespace-nowrap ${
                                    stat.pct >= 50 ? "text-emerald-400" : "text-red-400"
                                }`}>
                                    {stat.pct.toFixed(1)}%
                                </span>
                                <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap shrink-0">
                                    {stat.gained}/{stat.total}
                                </span>
                            </div>

                            {/* Mini Gainers vs Decliners Bar */}
                            <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden flex">
                                <div
                                    className="h-full bg-emerald-500 transition-all duration-300"
                                    style={{ width: `${gainerPct}%` }}
                                    title={`Gainers: ${stat.gained} (${gainerPct.toFixed(1)}%)`}
                                />
                                <div
                                    className="h-full bg-red-500 transition-all duration-300"
                                    style={{ width: `${declinerPct}%` }}
                                    title={`Decliners: ${stat.declined} (${declinerPct.toFixed(1)}%)`}
                                />
                            </div>

                            <span className="text-[9px] text-slate-500 mt-1 truncate">
                                {stat.gained} Up · {stat.declined} Down
                            </span>
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
