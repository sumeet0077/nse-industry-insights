// components/common/IndexDetailPage.tsx
"use client";

import { BreadthChart, ParticipationChart } from "@/components/charts/BreadthChart";
import { ThemePriceChart } from "@/components/charts/ThemePriceChart";
import { StockRRGClient } from "@/components/StockRRGClient";
import { MetricCardsRow } from "@/components/common/MetricCard";
import { ConstituentTable } from "@/components/tables/ConstituentTable";
import type { BreadthDataPoint, DelivHistEntry, MarketStatusEntry, TimeframeGainersStat } from "@/types";
import type { StockRRGPayload } from "@/lib/data";
import { GAINER_TIMEFRAMES } from "@/lib/metrics";
import { CaptureScreenshot } from "@/components/common/CaptureScreenshot";
import { useState, useRef, useEffect, useMemo } from "react";
import { makeTradingViewUrl, getTickerLabel } from "@/lib/utils";
import { TimeframeGainersBar, ActiveBreadthFilter } from "@/components/common/TimeframeGainersBar";
import { IpoListingTiersPopover } from "@/components/common/IpoListingTiersPopover";
import {
    IPO_TIERS,
    IPO_TIER_ORDER,
    getIpoTier,
    matchesIpoTiers,
    type IpoTierId,
} from "@/lib/ipoTiers";
import type { ConstituentPerformance } from "@/types";

interface IndexDetailPageProps {
    title: string;
    description: string;
    breadthData: BreadthDataPoint[];
    constituentData?: Array<{ ticker: string; above_50sma?: boolean | null; [k: string]: number | string | boolean | DelivHistEntry[] | null | undefined }>;
    inactiveConstituentData?: Array<{ ticker: string; above_50sma?: boolean | null; [k: string]: number | string | boolean | DelivHistEntry[] | null | undefined }>;
    marketStatus?: MarketStatusEntry | null;
    isIndustry?: boolean;
    globalLatestDate?: string | null;
    themeId: string;
    stockRRGData?: StockRRGPayload | null;
}

export function IndexDetailPage({
    title,
    description,
    breadthData,
    constituentData,
    inactiveConstituentData,
    marketStatus,
    isIndustry = false,
    globalLatestDate,
    themeId,
    stockRRGData,
}: IndexDetailPageProps) {
    const isIpoIndex = themeId === "market_breadth_ipo";
    const [activeTab, setActiveTab] = useState<"chart" | "constituents" | "price" | "rrg">("constituents");
    const [includeInactiveIpos, setIncludeInactiveIpos] = useState(false);
    const [activeIpoTiers, setActiveIpoTiers] = useState<Record<IpoTierId, boolean>>({
        day1: true,
        fresh: true,
        recent: true,
        m1_3: true,
        m3_6: true,
        m6_12: true,
        seasoned: false,
    });

    useEffect(() => {
        if (typeof window !== "undefined") {
            const params = new URLSearchParams(window.location.search);
            const tab = params.get("tab");
            if (tab === "rrg" || tab === "chart" || tab === "constituents" || tab === "price") {
                setActiveTab(tab);
            }
        }
    }, []);

    const [showCagr, setShowCagr] = useState(false);
    const [activeBreadthFilter, setActiveBreadthFilter] = useState<ActiveBreadthFilter | null>(null);
    const contentRef = useRef<HTMLDivElement>(null);

    // Latest + previous data points for metric cards
    const latest = breadthData.length > 0 ? breadthData[breadthData.length - 1] : null;
    const prev = breadthData.length > 1 ? breadthData[breadthData.length - 2] : latest;

    // Compute performance trend from Index_Close if available
    const performanceTrend = computePerformanceTrend(breadthData, showCagr);

    // IPO base universe (active latest-session by default + optional inactive toggle)
    const baseConstituentPool = useMemo(() => {
        const primary = constituentData ?? [];
        if (!isIpoIndex || !includeInactiveIpos || !inactiveConstituentData?.length) {
            return primary;
        }
        return [...primary, ...inactiveConstituentData];
    }, [isIpoIndex, includeInactiveIpos, constituentData, inactiveConstituentData]);

    const ipoTierCounts = useMemo<Record<IpoTierId, number>>(() => {
        const counts: Record<IpoTierId, number> = {
            day1: 0,
            fresh: 0,
            recent: 0,
            m1_3: 0,
            m3_6: 0,
            m6_12: 0,
            seasoned: 0,
        };
        if (!isIpoIndex) return counts;
        for (const row of baseConstituentPool) {
            const days = typeof row.listing_days === "number" ? row.listing_days : null;
            const tier = getIpoTier(days, row.is_ipo !== false);
            if (tier) counts[tier.id]++;
            else counts.seasoned++;
        }
        return counts;
    }, [isIpoIndex, baseConstituentPool]);

    const allIpoTiersSelected = useMemo(
        () => IPO_TIER_ORDER.every((k) => activeIpoTiers[k]),
        [activeIpoTiers]
    );

    const activeTierFilteredConstituents = useMemo(() => {
        if (!isIpoIndex) return baseConstituentPool;
        return baseConstituentPool.filter((row) =>
            matchesIpoTiers(row as unknown as ConstituentPerformance, activeIpoTiers)
        );
    }, [isIpoIndex, baseConstituentPool, activeIpoTiers]);

    // Compute CAGR-converted constituent data
    const displayConstituents = useMemo(() => {
        if (!showCagr) return activeTierFilteredConstituents;
        return activeTierFilteredConstituents.map((row) => {
            const newRow = { ...row };
            // 1Y CAGR same as absolute for 1 year
            if (typeof row["3Y"] === "number" && row["3Y"] !== null) {
                newRow["3Y"] = (Math.pow(1 + (row["3Y"] as number) / 100, 1 / 3) - 1) * 100;
            }
            if (typeof row["5Y"] === "number" && row["5Y"] !== null) {
                newRow["5Y"] = (Math.pow(1 + (row["5Y"] as number) / 100, 1 / 5) - 1) * 100;
            }
            return newRow;
        });
    }, [activeTierFilteredConstituents, showCagr]);

    // Compute breadth and timeframe gainers metrics
    const themeBreadth = useMemo(() => {
        const totalStocks = activeTierFilteredConstituents.length;
        const above200Set = new Set(marketStatus?.above || []);
        const below200Set = new Set(marketStatus?.below || []);
        const above200Sma = isIpoIndex
            ? activeTierFilteredConstituents.reduce((acc, row) => acc + (above200Set.has(row.ticker) ? 1 : 0), 0)
            : (marketStatus?.above?.length || 0);
        const below200Sma = isIpoIndex
            ? activeTierFilteredConstituents.reduce((acc, row) => acc + (below200Set.has(row.ticker) ? 1 : 0), 0)
            : (marketStatus?.below?.length || 0);
        const pctAbove200Sma = totalStocks > 0 ? (above200Sma / totalStocks) * 100 : 0;

        let above50Sma = 0;
        let below50Sma = 0;
        let unlisted50Sma = 0;
        for (const row of activeTierFilteredConstituents) {
            if (row.above_50sma === true) {
                above50Sma++;
            } else if (row.above_50sma === false) {
                below50Sma++;
            } else {
                unlisted50Sma++;
            }
        }
        const valid50Sma = above50Sma + below50Sma;
        const pctAbove50Sma = valid50Sma > 0 ? (above50Sma / valid50Sma) * 100 : null;

        const timeframes: Record<string, TimeframeGainersStat> = {};
        for (const tf of GAINER_TIMEFRAMES) {
            let gained = 0;
            let declined = 0;
            let flat = 0;
            let active = 0;

            for (const row of activeTierFilteredConstituents) {
                const ret = row[tf];
                if (ret === null || ret === undefined || isNaN(Number(ret))) continue;
                active++;
                const val = Number(ret);
                if (val > 0) gained++;
                else if (val < 0) declined++;
                else flat++;
            }
            const unlisted = totalStocks - active;
            const pct = active > 0 ? (gained / active) * 100 : 0;
            timeframes[tf] = { gained, declined, flat, total: active, unlisted, pct };
        }

        return {
            totalStocks,
            above200Sma,
            below200Sma,
            pctAbove200Sma,
            above50Sma,
            below50Sma,
            valid50Sma,
            unlisted50Sma,
            pctAbove50Sma,
            timeframes,
        };
    }, [activeTierFilteredConstituents, marketStatus, isIpoIndex]);

    const handleQuickTierChipClick = (tierKey: IpoTierId, isMultiSelect: boolean) => {
        if (isMultiSelect) {
            setActiveIpoTiers((prev) => ({ ...prev, [tierKey]: !prev[tierKey] }));
            return;
        }
        const activeKeys = IPO_TIER_ORDER.filter((k) => activeIpoTiers[k]);
        const isOnlyThisSelected = activeKeys.length === 1 && activeKeys[0] === tierKey;
        if (isOnlyThisSelected) {
            setActiveIpoTiers({ day1: true, fresh: true, recent: true, m1_3: true, m3_6: true, m6_12: true, seasoned: false });
        } else {
            const next: Record<IpoTierId, boolean> = {
                day1: false,
                fresh: false,
                recent: false,
                m1_3: false,
                m3_6: false,
                m6_12: false,
                seasoned: false,
            };
            next[tierKey] = true;
            setActiveIpoTiers(next);
        }
    };

    const isIpoSubsetActive = isIpoIndex && (!allIpoTiersSelected || includeInactiveIpos);

    // Handle clicking a card in TimeframeGainersBar
    const handleBreadthFilterChange = (filter: ActiveBreadthFilter | null) => {
        setActiveBreadthFilter(filter);
        if (filter && activeTab !== "constituents") {
            setActiveTab("constituents");
        }
    };

    // Filter constituents based on active breadth filter
    const filteredConstituents = useMemo(() => {
        if (!displayConstituents) return [];
        if (!activeBreadthFilter) return displayConstituents;

        if (activeBreadthFilter.type === "200sma") {
            const aboveSet = new Set(marketStatus?.above || []);
            return displayConstituents.filter((row) => aboveSet.has(row.ticker));
        }

        if (activeBreadthFilter.type === "50sma") {
            return displayConstituents.filter((row) => row.above_50sma === true);
        }

        if (activeBreadthFilter.type === "timeframe" && activeBreadthFilter.timeframe) {
            const tf = activeBreadthFilter.timeframe;
            return displayConstituents.filter((row) => {
                const val = row[tf];
                if (val === null || val === undefined || isNaN(Number(val))) return false;
                return Number(val) > 0;
            });
        }

        return displayConstituents;
    }, [displayConstituents, activeBreadthFilter, marketStatus]);


    // Component-level Data Freshness Check
    const globalLatestStr = globalLatestDate;
    let isPageStale = false;
    if (globalLatestStr && latest && latest.Date !== globalLatestStr) {
        isPageStale = true;
    }

    return (
        <div id="index-detail-capture-root" ref={contentRef} className="p-1">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-3">
                <div className="flex flex-col">
                    <h1 className="text-xl font-bold text-white">{title} Market Breadth</h1>
                    <p className="text-sm text-slate-400 mt-1">{description}</p>
                </div>
                <div className="flex items-center gap-3">
                    <CaptureScreenshot 
                        targetRef={contentRef} 
                        filename={`${title.replace(/\s+/g, '_')}_Dashboard`}
                        label="Capture Page"
                    />
                    {isPageStale && latest && (
                        <div className="bg-red-500/10 border border-red-500/20 text-red-400 text-xs px-3 py-1.5 rounded-full flex items-center gap-1.5 animate-pulse">
                            <span className="inline-block w-1.5 h-1.5 bg-red-400 rounded-full"></span>
                            Sync Error: {latest.Date}
                        </div>
                    )}
                </div>
            </div>

            {/* IPO Duration Filter Bar (Quick Chips + Listing Tiers Checklist + Active/Inactive Toggle) */}
            {isIpoIndex && (
                <div className="bg-[#111118] border border-[#1e1e2e] rounded-xl p-3.5 mb-4 shadow-sm space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                            <IpoListingTiersPopover
                                ipoOnly
                                activeTiers={activeIpoTiers}
                                onChange={setActiveIpoTiers}
                                tierCounts={ipoTierCounts}
                            />
                            <span className="text-xs text-slate-400">
                                Showing{" "}
                                <strong className="font-mono text-purple-300">
                                    {activeTierFilteredConstituents.length}
                                </strong>{" "}
                                of{" "}
                                <span className="font-mono text-slate-300">
                                    {baseConstituentPool.length}
                                </span>{" "}
                                {includeInactiveIpos ? "listed IPOs" : "active IPOs"}
                            </span>
                        </div>

                        {inactiveConstituentData && inactiveConstituentData.length > 0 && (
                            <button
                                type="button"
                                aria-pressed={includeInactiveIpos}
                                onClick={() => setIncludeInactiveIpos((prev) => !prev)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                                    includeInactiveIpos
                                        ? "bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/25"
                                        : "bg-slate-900/80 border-slate-700/70 text-slate-400 hover:text-slate-200 hover:border-slate-600"
                                }`}
                                title="Toggle symbols with < 252 trading bars that lacked latest-session volume or delivery telemetry"
                            >
                                {includeInactiveIpos
                                    ? `Active + Low-Data (${inactiveConstituentData.length} extra)`
                                    : `+ Include Inactive / Low-Data (${inactiveConstituentData.length})`}
                            </button>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() =>
                                setActiveIpoTiers({
                                    day1: true,
                                    fresh: true,
                                    recent: true,
                                    m1_3: true,
                                    m3_6: true,
                                    m6_12: true,
                                    seasoned: false,
                                })
                            }
                            aria-pressed={allIpoTiersSelected}
                            className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-all cursor-pointer ${
                                allIpoTiersSelected
                                    ? "bg-purple-600/25 border-purple-500/50 text-purple-200 shadow-sm"
                                    : "bg-[#0d0d14] border-slate-800 text-slate-400 hover:text-white hover:border-slate-700"
                            }`}
                        >
                            All IPOs ({baseConstituentPool.length})
                        </button>
                        {IPO_TIER_ORDER.map((tierKey) => {
                            const tier = IPO_TIERS[tierKey];
                            const cnt = ipoTierCounts[tierKey] || 0;
                            const isSelected = Boolean(activeIpoTiers[tierKey]);
                            const activeKeys = IPO_TIER_ORDER.filter((k) => activeIpoTiers[k]);
                            const isIsolated = isSelected && activeKeys.length === 1;

                            return (
                                <button
                                    key={tier.id}
                                    type="button"
                                    aria-pressed={isSelected}
                                    onClick={(e) => handleQuickTierChipClick(tierKey, e.shiftKey || e.metaKey || e.ctrlKey)}
                                    title={`${tier.label} (${tier.badgeTag}): ${tier.description}. Click to focus this stage; Shift+Click to multi-select.`}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-all cursor-pointer ${
                                        isIsolated
                                            ? `${tier.badgeBg} ${tier.badgeBorder} ${tier.badgeText} ring-1 ring-purple-500/40 font-semibold`
                                            : isSelected
                                            ? "bg-[#171726] border-slate-700/80 text-slate-200 hover:border-purple-500/40"
                                            : "bg-[#0d0d14] border-slate-800/80 text-slate-500 opacity-65 hover:opacity-100 hover:text-slate-300"
                                    }`}
                                >
                                    <span>{tier.label}</span>
                                    <span className="text-[10px] font-mono opacity-80">{tier.badgeTag}</span>
                                    <span className="px-1.5 py-0.2 rounded bg-black/30 text-[10px] font-mono font-semibold">
                                        {cnt}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Metric Cards */}
            {isIpoSubsetActive ? (
                <MetricCardsRow
                    total={themeBreadth.totalStocks}
                    above={themeBreadth.above200Sma}
                    below={themeBreadth.below200Sma}
                    percentage={
                        themeBreadth.above200Sma + themeBreadth.below200Sma > 0
                            ? (themeBreadth.above200Sma / (themeBreadth.above200Sma + themeBreadth.below200Sma)) * 100
                            : 0
                    }
                />
            ) : (
                latest && prev && (
                    <MetricCardsRow
                        total={latest.Total}
                        above={latest.Above}
                        below={latest.Below}
                        percentage={latest.Percentage}
                        prevAbove={prev.Above}
                        prevBelow={prev.Below}
                        prevPercentage={prev.Percentage}
                    />
                )
            )}

            {/* Timeframe Gainers & Breadth Breakdown Strip */}
            {constituentData && constituentData.length > 0 && (
                <TimeframeGainersBar
                    totalStocks={themeBreadth.totalStocks}
                    above200Sma={themeBreadth.above200Sma}
                    below200Sma={themeBreadth.below200Sma}
                    pctAbove200Sma={themeBreadth.pctAbove200Sma}
                    above50Sma={themeBreadth.above50Sma}
                    below50Sma={themeBreadth.below50Sma}
                    valid50Sma={themeBreadth.valid50Sma}
                    unlisted50Sma={themeBreadth.unlisted50Sma}
                    pctAbove50Sma={themeBreadth.pctAbove50Sma}
                    timeframes={themeBreadth.timeframes}
                    activeFilter={activeBreadthFilter}
                    onSelectFilter={handleBreadthFilterChange}
                />
            )}

            {/* Performance Trend (Equal Weighted) */}
            {performanceTrend && (
                <div className="bg-[#111118] border border-[#1e1e2e] rounded-lg p-3 mb-4">
                    <div className="flex items-center justify-between mb-2">
                        <h3 className="text-sm font-semibold text-white">Performance Trend (Equal Weighted)</h3>
                        <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={showCagr}
                                onChange={(e) => setShowCagr(e.target.checked)}
                                className="rounded border-slate-600 bg-slate-800 text-blue-500 focus:ring-blue-500 h-3.5 w-3.5"
                            />
                            Annualize Returns (CAGR)
                        </label>
                    </div>
                    <div className="grid grid-cols-4 lg:grid-cols-8 gap-2">
                        {Object.entries(performanceTrend).map(([period, value]) => (
                            <div key={period} className="text-center">
                                <p className="text-[10px] text-slate-500 uppercase">{period}</p>
                                <p
                                    className={`text-sm font-mono font-medium ${value === null
                                        ? "text-gray-500"
                                        : value >= 0
                                            ? "text-emerald-400"
                                            : "text-red-400"
                                        }`}
                                >
                                    {value === null ? "—" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`}
                                </p>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Tabs */}
            <div className="flex items-center justify-between mb-4 border-b border-[#1e1e2e]">
                <div className="flex gap-1">
                    {constituentData && constituentData.length > 0 && (
                        <button
                            onClick={() => setActiveTab("constituents")}
                            className={`px-4 py-2 text-sm font-medium transition-colors ${activeTab === "constituents"
                                ? "text-blue-400 border-b-2 border-blue-400"
                                : "text-slate-400 hover:text-white"
                                }`}
                        >
                            📋 Constituents
                        </button>
                    )}
                    <button
                        onClick={() => setActiveTab("chart")}
                        className={`px-4 py-2 text-sm font-medium transition-colors ${activeTab === "chart"
                            ? "text-blue-400 border-b-2 border-blue-400"
                            : "text-slate-400 hover:text-white"
                            }`}
                    >
                        📊 Market Breadth
                    </button>
                    <button
                        onClick={() => setActiveTab("price")}
                        className={`px-4 py-2 text-sm font-medium transition-colors ${activeTab === "price"
                            ? "text-blue-400 border-b-2 border-blue-400"
                            : "text-slate-400 hover:text-white"
                            }`}
                    >
                        📈 Chart
                    </button>
                    <button
                        onClick={() => setActiveTab("rrg")}
                        className={`px-4 py-2 text-sm font-medium transition-colors ${activeTab === "rrg"
                            ? "text-blue-400 border-b-2 border-blue-400"
                            : "text-slate-400 hover:text-white"
                            }`}
                    >
                        🔄 RRG
                    </button>
                </div>

                {/* CAGR Toggle was removed here as requested; using the one in performance trend */}
            </div>

            {/* Tab content */}
            {activeTab === "rrg" && (
                <StockRRGClient
                    title={title}
                    stockRRGData={stockRRGData ?? null}
                    fallbackConstituents={
                        marketStatus
                            ? [...(marketStatus.above || []), ...(marketStatus.below || []), ...(marketStatus.new_stock || [])]
                            : constituentData?.map(c => c.ticker) || []
                    }
                />
            )}

            {activeTab === "chart" && (
                <>
                    <BreadthChart data={breadthData} title={title} />

                    {/* Above / Below 200 SMA Lists */}
                    {marketStatus && (
                        <div className="mt-4">
                            <hr className="border-[#1e1e2e] mb-4" />
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                {/* Above 200 SMA */}
                                <div className="bg-emerald-500/5 border border-emerald-500/20 rounded-lg p-4">
                                    <h4 className="text-sm font-semibold text-emerald-400 mb-3">
                                        📈 Above 200 SMA ({marketStatus.above?.length ?? 0})
                                    </h4>
                                    {marketStatus.above && marketStatus.above.length > 0 ? (
                                        <div className="flex flex-wrap gap-1.5">
                                            {marketStatus.above.map((ticker) => (
                                                <a
                                                    key={ticker}
                                                    href={makeTradingViewUrl(ticker)}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="text-xs bg-emerald-500/10 text-emerald-300 px-2 py-1 rounded hover:bg-emerald-500/20 transition-colors font-mono"
                                                >
                                                    {getTickerLabel(ticker)}
                                                </a>
                                            ))}
                                        </div>
                                    ) : (
                                        <p className="text-xs text-slate-500">None</p>
                                    )}
                                </div>

                                {/* Below 200 SMA */}
                                <div className="bg-red-500/5 border border-red-500/20 rounded-lg p-4">
                                    <h4 className="text-sm font-semibold text-red-400 mb-3">
                                        📉 Below 200 SMA ({marketStatus.below?.length ?? 0})
                                    </h4>
                                    {marketStatus.below && marketStatus.below.length > 0 ? (
                                        <div className="flex flex-wrap gap-1.5">
                                            {marketStatus.below.map((ticker) => (
                                                <a
                                                    key={ticker}
                                                    href={makeTradingViewUrl(ticker)}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="text-xs bg-red-500/10 text-red-300 px-2 py-1 rounded hover:bg-red-500/20 transition-colors font-mono"
                                                >
                                                    {getTickerLabel(ticker)}
                                                </a>
                                            ))}
                                        </div>
                                    ) : (
                                        <p className="text-xs text-slate-500">None</p>
                                    )}
                                </div>
                            </div>

                            {/* New Stocks */}
                            {marketStatus.new_stock && marketStatus.new_stock.length > 0 && (
                                <div className="bg-amber-500/5 border border-amber-500/20 rounded-lg p-4 mt-4">
                                    <h4 className="text-sm font-semibold text-amber-400 mb-3">
                                        🆕 New Stock — Insufficient History for 200 SMA ({marketStatus.new_stock.length})
                                    </h4>
                                    <div className="flex flex-wrap gap-1.5">
                                        {marketStatus.new_stock.map((ticker) => (
                                            <a
                                                key={ticker}
                                                href={makeTradingViewUrl(ticker)}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="text-xs bg-amber-500/10 text-amber-300 px-2 py-1 rounded hover:bg-amber-500/20 transition-colors font-mono"
                                            >
                                                {getTickerLabel(ticker)}
                                            </a>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    <ParticipationChart data={breadthData} title={title} />
                </>
            )}

            {activeTab === "constituents" && filteredConstituents && (
                <div>
                    <ConstituentTable data={filteredConstituents} showCagr={showCagr} defaultShowListingAge={isIpoIndex} />
                </div>
            )}

            {activeTab === "price" && (
                <ThemePriceChart primaryData={breadthData} title={title} themeId={themeId} />
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Compute performance trend from Index_Close data
// ---------------------------------------------------------------------------
function computePerformanceTrend(
    data: BreadthDataPoint[],
    useCagr: boolean
): Record<string, number | null> | null {
    if (data.length === 0) return null;

    const latest = data[data.length - 1];
    // Check if Index_Close exists
    if (latest.Index_Close === undefined || latest.Index_Close === null) return null;

    const currentPrice = latest.Index_Close;
    const latestDate = new Date(latest.Date);

    const periods: Record<string, number> = {
        "1 Day": 1,
        "1 Week": 7,
        "1 Month": 30,
        "3 Months": 90,
        "6 Months": 180,
        "1 Year": 365,
        "3 Years": 365 * 3,
        "5 Years": 365 * 5,
    };

    const result: Record<string, number | null> = {};

    for (const [name, days] of Object.entries(periods)) {
        const targetDate = new Date(latestDate);
        targetDate.setDate(targetDate.getDate() - days);
        const targetStr = targetDate.toISOString().split("T")[0];

        // Find closest past row
        let pastIdx = -1;
        for (let i = data.length - 1; i >= 0; i--) {
            if (data[i].Date <= targetStr) {
                pastIdx = i;
                break;
            }
        }

        if (pastIdx >= 0 && data[pastIdx].Index_Close && data[pastIdx].Index_Close! > 0) {
            let ret = ((currentPrice - data[pastIdx].Index_Close!) / data[pastIdx].Index_Close!) * 100;
            if (useCagr && (name === "1 Year" || name === "3 Years" || name === "5 Years")) {
                const yrs = name === "1 Year" ? 1 : name === "3 Years" ? 3 : 5;
                ret = (Math.pow(1 + ret / 100, 1 / yrs) - 1) * 100;
            }
            result[name] = ret;
        } else {
            result[name] = null;
        }
    }

    return result;
}
