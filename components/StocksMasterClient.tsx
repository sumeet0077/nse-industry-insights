"use client";

import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { Search, X, Check, ChevronDown, ChevronUp, CheckSquare, LayoutGrid, List, Table2, Filter, Copy, ArrowUpDown, Sparkles, Zap } from "lucide-react";
import { IndexConfig, PerformanceRow, MarketStatus, ConstituentPerformanceMap, ConstituentPerformance } from "@/types";
import { METRIC_CONFIG, CATEGORIES } from "@/lib/config";
import { getTickerLabel, makeTradingViewUrl, makeTradingViewSymbol, resolveDataKey } from "@/lib/utils";
import { getMetricValue, formatMetricReturn, getMetricColor } from "@/lib/metrics";
import { CaptureScreenshot } from "@/components/common/CaptureScreenshot";
import { CopyWatchlistButton } from "@/components/common/CopyWatchlistButton";
import { ColumnPickerDropdown, type ColumnPickerOption } from "@/components/common/ColumnPickerDropdown";
import { DeliveryStreakBadge } from "@/components/common/DeliveryStreakBadge";
import { DeliveryStreakFilterBar } from "@/components/common/DeliveryStreakFilterBar";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { IpoTierId, DEFAULT_IPO_TIERS, matchesIpoTiers, getIpoBadgeStyle } from "@/lib/ipoTiers";
import { IpoListingTiersPopover } from "@/components/common/IpoListingTiersPopover";
import {
    computeDeliveryStreakState,
    DEFAULT_DELIVERY_STREAK_FILTER,
    matchesDeliveryStreakFilters,
    type DeliveryStreakFilterConfig,
} from "@/lib/deliveryStreak";

const DEFAULT_STOCKS_MASTER_COLS = ["1D", "1W", "RS (20D)", "RS (50D)", "ibd_rs_rating", "rs_lead_breakout", "deliv_pct", "deliv_streak"];

const STOCKS_MASTER_COLUMN_OPTIONS: ColumnPickerOption[] = [
    ...METRIC_CONFIG.filter((opt) => opt.stockValue !== "ibd_rs_rating" && !opt.label.startsWith("RS")).map((opt) => ({
        key: opt.stockValue,
        label: opt.label,
        group: "Returns",
    })),
    ...METRIC_CONFIG.filter((opt) => opt.label.startsWith("RS") && opt.stockValue !== "ibd_rs_rating").map((opt) => ({
        key: opt.stockValue,
        label: opt.label,
        group: "Relative Strength",
    })),
    { key: "ibd_rs_rating", label: "RS Rating", group: "Relative Strength" },
    { key: "rs_lead_breakout", label: "RS Lead", group: "Relative Strength" },
    { key: "deliv_pct", label: "Delivery %", group: "Volume & Delivery" },
    { key: "deliv_streak", label: "Deliv Streak", group: "Volume & Delivery" },
    { key: "listing_days", label: "Listing Age", group: "Signals & Listing" },
];

const ALL_STOCKS_MASTER_COL_KEYS = STOCKS_MASTER_COLUMN_OPTIONS.map((opt) => opt.key);

function renderDeliveryPctCell(delivPct: number | null | undefined): React.ReactNode {
    if (delivPct === null || delivPct === undefined || isNaN(delivPct)) {
        return <span className="text-slate-600 text-xs">—</span>;
    }
    const color =
        delivPct >= 60 ? "text-emerald-400 font-semibold" :
        delivPct >= 45 ? "text-cyan-300 font-medium" :
        "text-slate-300";
    return <span className={`font-mono tabular-nums ${color}`}>{delivPct.toFixed(1)}%</span>;
}

interface StocksMasterClientProps {
    allConfigs: IndexConfig[];
    performanceData: PerformanceRow[];
    marketStatus: MarketStatus;
    constituentPerformance: ConstituentPerformanceMap;
}

function resolveMarketStatusKey(configTitle: string, statusKeys: string[]) {
    if (statusKeys.includes(configTitle)) return configTitle;
    const upperKey = configTitle.toUpperCase();
    if (statusKeys.includes(upperKey)) return upperKey;
    if (configTitle.startsWith("Nifty ")) {
        const niftyUpper = "NIFTY " + configTitle.slice(6).toUpperCase();
        if (statusKeys.includes(niftyUpper)) return niftyUpper;
    }
    const resolvedTitle = resolveDataKey(configTitle);
    return statusKeys.find(k => k.toLowerCase() === resolvedTitle) || null;
}

function getIbdBadgeStyle(rating: number | null | undefined): { bg: string; text: string; border: string; label: string } {
    if (rating === null || rating === undefined) {
        return { bg: "bg-slate-900/60", text: "text-slate-500", border: "border-slate-800", label: "—" };
    }
    if (rating >= 90) {
        return { bg: "bg-emerald-950/80", text: "text-emerald-300", border: "border-emerald-700/80", label: `RS ${rating}` };
    }
    if (rating >= 80) {
        return { bg: "bg-cyan-950/80", text: "text-cyan-300", border: "border-cyan-700/80", label: `RS ${rating}` };
    }
    if (rating >= 50) {
        return { bg: "bg-slate-800/80", text: "text-slate-300", border: "border-slate-700", label: `RS ${rating}` };
    }
    return { bg: "bg-red-950/40", text: "text-red-400", border: "border-red-900/50", label: `RS ${rating}` };
}

export function StocksMasterClient({ allConfigs, performanceData, marketStatus, constituentPerformance }: StocksMasterClientProps) {
    const [selectedThemeIds, setSelectedThemeIds] = useLocalStorage<string[]>("sm_themes", []);
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [stockSearchQuery, setStockSearchQuery] = useState("");
    const [activeCategory, setActiveCategory] = useLocalStorage<string>("sm_category", "all");
    
    const [sectorSortCol, setSectorSortCol] = useLocalStorage<keyof PerformanceRow>("sm_sectorSort", "1 Day");
    const [sectorSortDesc, setSectorSortDesc] = useLocalStorage("sm_sectorDesc", true);
    
    const [stockSortCol, setStockSortCol] = useLocalStorage<keyof ConstituentPerformance>("sm_stockSort", "1D");
    const [stockSortDesc, setStockSortDesc] = useLocalStorage("sm_stockDesc", true);

    // 3-Way View Mode: Grid (Cards Grid), Stack (Grouped Sectors Stack), Unified (Unified All-Stocks Flat Table)
    const [viewMode, setViewMode] = useLocalStorage<"grid" | "stack" | "unified">("sm_view", "grid");

    // Granular IPO Listing Tiers Multi-Select (with backward-compatibility migration)
    const [ipoTiers, setIpoTiers] = useLocalStorage<Record<IpoTierId, boolean>>("sm_ipoTiers", () => {
        if (typeof window !== "undefined") {
            const legacy = localStorage.getItem("sm_ipoFilter");
            if (legacy) {
                try {
                    const parsed = JSON.parse(legacy);
                    if (parsed === "exclude_ipos") {
                        return {
                            day1: false,
                            fresh: false,
                            recent: false,
                            m1_3: false,
                            m3_6: false,
                            m6_12: false,
                            seasoned: true,
                        };
                    }
                    if (parsed === "only_ipos") {
                        return {
                            day1: true,
                            fresh: true,
                            recent: true,
                            m1_3: true,
                            m3_6: true,
                            m6_12: true,
                            seasoned: false,
                        };
                    }
                } catch (_) {}
            }
        }
        return DEFAULT_IPO_TIERS;
    });

    // Funnel Presets: All / RS >= 80 (Top 20%) / RS Lead Breakout / Elite 90+ RS
    const [funnelFilter, setFunnelFilter] = useLocalStorage<"all" | "rs80" | "rs_lead" | "rs90">("sm_funnelFilter", "all");
    const [streakFilter, setStreakFilter] = useState<DeliveryStreakFilterConfig>(DEFAULT_DELIVERY_STREAK_FILTER);

    // Fast Page Sizing: 50 / 100 / 250 / 0 (All)
    const [pageSize, setPageSize] = useLocalStorage<number>("sm_pageSize", 100);

    // Unified Table Universal Column Sorting
    const [unifiedSortCol, setUnifiedSortCol] = useLocalStorage<string>("sm_unifiedSortCol", "ibd_rs_rating");
    const [unifiedSortDesc, setUnifiedSortDesc] = useLocalStorage<boolean>("sm_unifiedSortDesc", true);

    // Visible columns with automatic migration to ensure deliv_streak, deliv_pct and rs_lead_breakout are included
    const [visibleColumns, setVisibleColumns] = useLocalStorage<string[]>("sm_cols_v4", () => {
        if (typeof window !== "undefined") {
            const legacy =
                localStorage.getItem("sm_cols_v3") ??
                localStorage.getItem("sm_cols_v2") ??
                localStorage.getItem("sm_cols");
            if (legacy) {
                try {
                    const parsed = JSON.parse(legacy);
                    if (Array.isArray(parsed)) {
                        const next = [...parsed];
                        if (!next.includes("rs_lead_breakout")) next.push("rs_lead_breakout");
                        if (!next.includes("deliv_pct")) next.push("deliv_pct");
                        if (!next.includes("deliv_streak")) next.push("deliv_streak");
                        return next;
                    }
                } catch (_) {}
            }
        }
        return [...DEFAULT_STOCKS_MASTER_COLS];
    });

    // Stock Selection per sector
    const [selectedStocksBySector, setSelectedStocksBySector] = useLocalStorage<Record<string, string[]>>("sm_stocksBySector", {});
    const [activeSectorDropdown, setActiveSectorDropdown] = useState<string | null>(null);

    const dropdownRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const sectorStockDropdownRef = useRef<HTMLDivElement>(null);
    const captureRef = useRef<HTMLDivElement>(null);

    const visibleColumnMap = useMemo(() => {
        const map: Record<string, boolean> = {};
        ALL_STOCKS_MASTER_COL_KEYS.forEach((k) => {
            map[k] = visibleColumns.includes(k);
        });
        return map;
    }, [visibleColumns]);

    // Auto-focus search input when themes dropdown opens
    useEffect(() => {
        if (isDropdownOpen) {
            const timer = setTimeout(() => {
                searchInputRef.current?.focus();
            }, 50);
            return () => clearTimeout(timer);
        }
    }, [isDropdownOpen]);

    // Close dropdowns on outside click
    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsDropdownOpen(false);
            }
            if (sectorStockDropdownRef.current && !sectorStockDropdownRef.current.contains(event.target as Node)) {
                setActiveSectorDropdown(null);
            }
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    const statusKeys = useMemo(() => Object.keys(marketStatus), [marketStatus]);

    const themeTickerIndex = useMemo(() => {
        const map = new Map<string, Set<string>>();
        for (const cfg of allConfigs) {
            const resolvedKey = resolveMarketStatusKey(cfg.title, statusKeys);
            const entry = resolvedKey ? marketStatus[resolvedKey] : null;
            const tickers = new Set<string>();
            if (entry) {
                for (const t of [...(entry.above || []), ...(entry.below || []), ...(entry.new_stock || [])]) {
                    const clean = getTickerLabel(t).toLowerCase();
                    if (clean) tickers.add(clean);
                }
            }
            map.set(cfg.id, tickers);
        }
        return map;
    }, [allConfigs, marketStatus, statusKeys]);

    const filteredConfigs = useMemo(() => {
        let base = allConfigs;
        if (activeCategory !== "all") {
            base = base.filter(c => c.category === activeCategory);
        }
        const trimmedQ = searchQuery.trim().toLowerCase();
        if (!trimmedQ) return base;
        const tokens = trimmedQ.split(/\s+/).filter(Boolean);
        return base.filter((c) => {
            const haystack = `${c.title} ${c.description || ""} ${c.category.replace("-", " ")}`.toLowerCase();
            const allTextTokensMatch = tokens.every((tok) => haystack.includes(tok));
            if (allTextTokensMatch) return true;
            // Single-token ticker lookup (e.g. searching "RELIANCE" finds matching themes)
            if (tokens.length === 1) {
                const tickerSet = themeTickerIndex.get(c.id);
                if (tickerSet) {
                    for (const tk of tickerSet) {
                        if (tk.includes(tokens[0])) return true;
                    }
                }
            }
            return false;
        });
    }, [allConfigs, searchQuery, activeCategory, themeTickerIndex]);

    const toggleTheme = (id: string) => {
        setSelectedThemeIds(prev => 
            prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
        );
    };

    const handleSelectAll = () => {
        const idsToAdd = filteredConfigs.map(c => c.id).filter(id => !selectedThemeIds.includes(id));
        setSelectedThemeIds(prev => [...prev, ...idsToAdd]);
    };

    const handleDeselectAll = () => {
        const idsToRemove = filteredConfigs.map(c => c.id);
        setSelectedThemeIds(prev => prev.filter(id => !idsToRemove.includes(id)));
    };

    const clearSelection = () => {
        setSelectedThemeIds([]);
    };

    const toggleColumn = (col: string) => {
        setVisibleColumns(prev => 
            prev.includes(col) ? prev.filter(x => x !== col) : [...prev, col]
        );
    };

    const toggleStockForSector = (sectorId: string, ticker: string, allTickers: string[]) => {
        setSelectedStocksBySector(prev => {
            const currentSelected = (sectorId in prev) ? prev[sectorId] : allTickers;
            let newSelected: string[];
            if (currentSelected.includes(ticker)) {
                newSelected = currentSelected.filter(t => t !== ticker);
            } else {
                newSelected = [...currentSelected, ticker];
            }
            if (newSelected.length === allTickers.length) {
                const copy = { ...prev };
                delete copy[sectorId];
                return copy;
            }
            return { ...prev, [sectorId]: newSelected };
        });
    };

    const selectAllStocksForSector = (sectorId: string) => {
        setSelectedStocksBySector(prev => {
            const copy = { ...prev };
            delete copy[sectorId];
            return copy;
        });
    };

    const deselectAllStocksForSector = (sectorId: string) => {
        setSelectedStocksBySector(prev => ({
            ...prev,
            [sectorId]: []
        }));
    };

    const resetDefaults = () => {
        setSelectedThemeIds([]);
        setSelectedStocksBySector({});
        setSearchQuery("");
        setStockSearchQuery("");
        setActiveCategory("all");
        setSectorSortCol("1 Day");
        setSectorSortDesc(true);
        setStockSortCol("1D");
        setStockSortDesc(true);
        setVisibleColumns([...DEFAULT_STOCKS_MASTER_COLS]);
        setViewMode("grid");
        setIpoTiers({ ...DEFAULT_IPO_TIERS });
        setFunnelFilter("all");
        setStreakFilter(DEFAULT_DELIVERY_STREAK_FILTER);
        setPageSize(100);
        setUnifiedSortCol("ibd_rs_rating");
        setUnifiedSortDesc(true);
    };

    // Calculate Sector Data for Grid & Stacked Views
    const sectorData = useMemo(() => {
        const selectedConfigs = allConfigs.filter(c => selectedThemeIds.includes(c.id));
        
        const data = selectedConfigs.map(config => {
            const perf = performanceData.find(p => p["Theme/Index"] === config.title) || null;
            const resolvedKey = resolveMarketStatusKey(config.title, statusKeys);
            const statusEntry = resolvedKey ? marketStatus[resolvedKey] : null;
            let tickers: string[] = [];
            if (statusEntry) {
                tickers = [...(statusEntry.above || []), ...(statusEntry.below || []), ...(statusEntry.new_stock || [])];
                tickers = Array.from(new Set(tickers));
            }

            let stocks = tickers.map(ticker => ({
                ticker,
                label: getTickerLabel(ticker),
                perf: constituentPerformance[ticker] || null
            }));

            // Apply IPO Listing Tiers Filter in Sector Cards
            stocks = stocks.filter(s => matchesIpoTiers(s.perf, ipoTiers));

            // Apply Stock Search Filter in Sector Cards
            const trimmedStockQ = stockSearchQuery.trim().toLowerCase();
            if (trimmedStockQ) {
                stocks = stocks.filter(
                    (s) =>
                        s.label.toLowerCase().includes(trimmedStockQ) ||
                        s.ticker.toLowerCase().includes(trimmedStockQ)
                );
            }

            // Apply Funnel Filter in Sector Cards
            if (funnelFilter === "rs80") {
                stocks = stocks.filter(s => (s.perf?.ibd_rs_rating ?? 0) >= 80);
            } else if (funnelFilter === "rs90") {
                stocks = stocks.filter(s => (s.perf?.ibd_rs_rating ?? 0) >= 90);
            } else if (funnelFilter === "rs_lead") {
                stocks = stocks.filter(s => s.perf?.rs_lead_breakout === true);
            }

            // Apply Delivery Streak Filter in Sector Cards
            if (streakFilter.minStreak > 0 || streakFilter.volConfirmedOnly || streakFilter.risingOnly) {
                stocks = stocks.filter((s) =>
                    matchesDeliveryStreakFilters(
                        computeDeliveryStreakState({
                            delivHist: s.perf?.deliv_hist,
                            delivPct: s.perf?.deliv_pct,
                            fallbackStreak: s.perf?.deliv_streak,
                            volSurge: s.perf?.vol_surge,
                            delivSurge: s.perf?.deliv_surge,
                            threshold: streakFilter.threshold,
                        }),
                        streakFilter
                    )
                );
            }

            // Sort Stocks
            stocks.sort((a, b) => {
                let valA = 0;
                let valB = 0;
                if (stockSortCol === "ibd_rs_rating") {
                    valA = a.perf?.ibd_rs_rating ?? -999;
                    valB = b.perf?.ibd_rs_rating ?? -999;
                } else if (stockSortCol === "deliv_pct") {
                    valA = a.perf?.deliv_pct ?? -999;
                    valB = b.perf?.deliv_pct ?? -999;
                } else if (stockSortCol === ("deliv_streak" as keyof ConstituentPerformance)) {
                    valA = computeDeliveryStreakState({
                        delivHist: a.perf?.deliv_hist,
                        delivPct: a.perf?.deliv_pct,
                        fallbackStreak: a.perf?.deliv_streak,
                        volSurge: a.perf?.vol_surge,
                        threshold: streakFilter.threshold,
                    }).streak ?? -999;
                    valB = computeDeliveryStreakState({
                        delivHist: b.perf?.deliv_hist,
                        delivPct: b.perf?.deliv_pct,
                        fallbackStreak: b.perf?.deliv_streak,
                        volSurge: b.perf?.vol_surge,
                        threshold: streakFilter.threshold,
                    }).streak ?? -999;
                } else {
                    valA = a.perf ? (getMetricValue(a.perf as any, stockSortCol) || 0) : 0;
                    valB = b.perf ? (getMetricValue(b.perf as any, stockSortCol) || 0) : 0;
                }
                return stockSortDesc ? valB - valA : valA - valB;
            });

            // If sector has custom selection in state, respect it (including empty array [] for Clear).
            // Default state (sector not in selectedStocksBySector) means ALL stocks are selected.
            const hasCustomSelection = config.id in selectedStocksBySector;
            const selectedForThisSector = hasCustomSelection ? selectedStocksBySector[config.id] : null;
            const filteredStocks = selectedForThisSector !== null 
                ? stocks.filter(s => selectedForThisSector.includes(s.ticker))
                : stocks;

            return {
                config,
                perf,
                allStocks: stocks,
                stocks: filteredStocks
            };
        });

        data.sort((a, b) => {
            const valA = a.perf ? (a.perf[sectorSortCol as keyof PerformanceRow] as number) || 0 : 0;
            const valB = b.perf ? (b.perf[sectorSortCol as keyof PerformanceRow] as number) || 0 : 0;
            return sectorSortDesc ? valB - valA : valA - valB;
        });

        return data;
    }, [allConfigs, selectedThemeIds, performanceData, marketStatus, constituentPerformance, statusKeys, sectorSortCol, sectorSortDesc, stockSortCol, stockSortDesc, selectedStocksBySector, ipoTiers, funnelFilter, streakFilter, stockSearchQuery]);

    // Candidate stocks across selected themes (prioritizing Industries -> Sectors -> Broad Market for theme badges)
    const candidateStocks = useMemo(() => {
        const CATEGORY_PRIORITY: Record<string, number> = {
            industries: 0,
            sectors: 1,
            "broad-market": 2,
        };
        const rawConfigs = selectedThemeIds.length > 0
            ? allConfigs.filter(c => selectedThemeIds.includes(c.id))
            : allConfigs;
        const targetConfigs = [...rawConfigs].sort(
            (a, b) => (CATEGORY_PRIORITY[a.category] ?? 9) - (CATEGORY_PRIORITY[b.category] ?? 9)
        );

        const seenTickers = new Map<string, {
            ticker: string;
            label: string;
            themeTitle: string;
            themeId: string;
            perf: ConstituentPerformance | null;
        }>();

        for (const config of targetConfigs) {
            const resolvedKey = resolveMarketStatusKey(config.title, statusKeys);
            const statusEntry = resolvedKey ? marketStatus[resolvedKey] : null;
            if (!statusEntry) continue;

            const tickers = [...(statusEntry.above || []), ...(statusEntry.below || []), ...(statusEntry.new_stock || [])];
            for (const t of tickers) {
                if (!seenTickers.has(t)) {
                    seenTickers.set(t, {
                        ticker: t,
                        label: getTickerLabel(t),
                        themeTitle: config.title,
                        themeId: config.id,
                        perf: constituentPerformance[t] || null
                    });
                }
            }
        }

        return Array.from(seenTickers.values());
    }, [allConfigs, selectedThemeIds, marketStatus, constituentPerformance, statusKeys]);

    // Dynamic Pre-Filter IPO Tier Counts calculated from candidate stocks
    const ipoTierCounts = useMemo(() => {
        const counts: Record<IpoTierId, number> = {
            day1: 0,
            fresh: 0,
            recent: 0,
            m1_3: 0,
            m3_6: 0,
            m6_12: 0,
            seasoned: 0,
        };
        for (const item of candidateStocks) {
            const days = item.perf?.listing_days;
            const isIpo = item.perf?.is_ipo;
            if (days === undefined || days === null || isIpo === false || days >= 253) {
                counts.seasoned++;
            } else if (days <= 1) {
                counts.day1++;
            } else if (days <= 15) {
                counts.fresh++;
            } else if (days <= 30) {
                counts.recent++;
            } else if (days <= 90) {
                counts.m1_3++;
            } else if (days <= 180) {
                counts.m3_6++;
            } else {
                counts.m6_12++;
            }
        }
        return counts;
    }, [candidateStocks]);

    // Flat Unified Stocks List across candidate stocks, filtered by active Stock Search, IPO Tiers, Funnel & Delivery Streak
    const unifiedStocks = useMemo(() => {
        let list = candidateStocks.filter(item => matchesIpoTiers(item.perf, ipoTiers));

        const trimmedStockQ = stockSearchQuery.trim().toLowerCase();
        if (trimmedStockQ) {
            list = list.filter(
                (item) =>
                    item.label.toLowerCase().includes(trimmedStockQ) ||
                    item.ticker.toLowerCase().includes(trimmedStockQ) ||
                    item.themeTitle.toLowerCase().includes(trimmedStockQ)
            );
        }

        // Quick Funnel Filter
        if (funnelFilter === "rs80") {
            list = list.filter(item => (item.perf?.ibd_rs_rating ?? 0) >= 80);
        } else if (funnelFilter === "rs90") {
            list = list.filter(item => (item.perf?.ibd_rs_rating ?? 0) >= 90);
        } else if (funnelFilter === "rs_lead") {
            list = list.filter(item => item.perf?.rs_lead_breakout === true);
        }

        // Delivery Streak Filter
        if (streakFilter.minStreak > 0 || streakFilter.volConfirmedOnly || streakFilter.risingOnly) {
            list = list.filter((item) =>
                matchesDeliveryStreakFilters(
                    computeDeliveryStreakState({
                        delivHist: item.perf?.deliv_hist,
                        delivPct: item.perf?.deliv_pct,
                        fallbackStreak: item.perf?.deliv_streak,
                        volSurge: item.perf?.vol_surge,
                        delivSurge: item.perf?.deliv_surge,
                        threshold: streakFilter.threshold,
                    }),
                    streakFilter
                )
            );
        }

        // Universal Column Sorting
        list.sort((a, b) => {
            let valA: any = 0;
            let valB: any = 0;

            if (unifiedSortCol === "ticker") {
                valA = a.label;
                valB = b.label;
                return unifiedSortDesc ? valB.localeCompare(valA) : valA.localeCompare(valB);
            }
            if (unifiedSortCol === "theme") {
                valA = a.themeTitle;
                valB = b.themeTitle;
                return unifiedSortDesc ? valB.localeCompare(valA) : valA.localeCompare(valB);
            }
            if (unifiedSortCol === "ibd_rs_rating") {
                valA = a.perf?.ibd_rs_rating ?? -999;
                valB = b.perf?.ibd_rs_rating ?? -999;
            } else if (unifiedSortCol === "listing_days") {
                // Direction-aware fallback so Day 1 IPOs rise to top when ascending
                const fallback = unifiedSortDesc ? -1 : 999999;
                valA = a.perf?.listing_days ?? fallback;
                valB = b.perf?.listing_days ?? fallback;
            } else if (unifiedSortCol === "rs_lead_breakout") {
                valA = a.perf?.rs_lead_breakout ? 1 : 0;
                valB = b.perf?.rs_lead_breakout ? 1 : 0;
            } else if (unifiedSortCol === "deliv_pct") {
                valA = a.perf?.deliv_pct ?? -999;
                valB = b.perf?.deliv_pct ?? -999;
            } else if (unifiedSortCol === "deliv_streak") {
                valA = computeDeliveryStreakState({
                    delivHist: a.perf?.deliv_hist,
                    delivPct: a.perf?.deliv_pct,
                    fallbackStreak: a.perf?.deliv_streak,
                    volSurge: a.perf?.vol_surge,
                    threshold: streakFilter.threshold,
                }).streak ?? -999;
                valB = computeDeliveryStreakState({
                    delivHist: b.perf?.deliv_hist,
                    delivPct: b.perf?.deliv_pct,
                    fallbackStreak: b.perf?.deliv_streak,
                    volSurge: b.perf?.vol_surge,
                    threshold: streakFilter.threshold,
                }).streak ?? -999;
            } else {
                valA = a.perf ? (getMetricValue(a.perf as any, unifiedSortCol) ?? -9999) : -9999;
                valB = b.perf ? (getMetricValue(b.perf as any, unifiedSortCol) ?? -9999) : -9999;
            }

            return unifiedSortDesc ? valB - valA : valA - valB;
        });

        return list;
    }, [candidateStocks, ipoTiers, funnelFilter, streakFilter, stockSearchQuery, unifiedSortCol, unifiedSortDesc]);

    const displayedUnifiedStocks = useMemo(() => {
        if (pageSize === 0) return unifiedStocks;
        return unifiedStocks.slice(0, pageSize);
    }, [unifiedStocks, pageSize]);

    const handleUnifiedSort = (col: string) => {
        if (unifiedSortCol === col) {
            setUnifiedSortDesc(prev => !prev);
        } else {
            setUnifiedSortCol(col);
            setUnifiedSortDesc(col === "ticker" || col === "theme" ? false : true);
        }
    };

    const getStocksMasterTickers = useCallback((): string[] => {
        const list = viewMode === "unified"
            ? unifiedStocks.map(s => s.ticker)
            : sectorData.flatMap(g => g.stocks.map(s => s.ticker));
        return list;
    }, [viewMode, unifiedStocks, sectorData]);

    return (
        <div className="flex flex-col gap-6">
            {/* Controls Bar */}
            <div className="flex flex-wrap gap-4 items-end bg-[#111118] p-4 rounded-xl border border-[#1e1e2e]">
                
                {/* Sector Selector */}
                <div className="relative flex-1 min-w-[280px]" ref={dropdownRef}>
                    <label className="block text-xs font-semibold text-slate-400 mb-1.5 uppercase tracking-wider">Themes / Sectors</label>
                    <div 
                        className="bg-[#1a1a2e] border border-slate-700/60 rounded-md px-2.5 py-2 flex items-center justify-between gap-2 cursor-pointer min-h-[42px]"
                        onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                    >
                        <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
                            {selectedThemeIds.length === 0 ? (
                                <span className="text-slate-500 text-sm pl-0.5 truncate">
                                    {viewMode === "unified" ? "All themes included (or click to filter)..." : "Select themes to compare..."}
                                </span>
                            ) : (
                                <>
                                    {selectedThemeIds.slice(0, 3).map((id) => {
                                        const config = allConfigs.find((c) => c.id === id);
                                        return (
                                            <span key={id} className="bg-blue-500/20 text-blue-300 text-xs px-2 py-0.5 rounded-md border border-blue-500/30 inline-flex items-center gap-1 max-w-[200px]">
                                                <span className="truncate">{config?.title}</span>
                                                <button
                                                    type="button"
                                                    onClick={(e) => { e.stopPropagation(); toggleTheme(id); }}
                                                    className="hover:text-blue-200 shrink-0"
                                                    aria-label={`Remove ${config?.title ?? "theme"}`}
                                                >
                                                    <X size={12} />
                                                </button>
                                            </span>
                                        );
                                    })}
                                    {selectedThemeIds.length > 3 && (
                                        <span className="bg-slate-800 text-slate-300 text-xs px-2 py-0.5 rounded-md border border-slate-700 font-mono shrink-0">
                                            +{selectedThemeIds.length - 3} more ({selectedThemeIds.length} total)
                                        </span>
                                    )}
                                </>
                            )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                            {selectedThemeIds.length > 0 && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        clearSelection();
                                    }}
                                    className="text-slate-500 hover:text-red-400 p-0.5 rounded transition-colors"
                                    title="Clear selected themes"
                                    aria-label="Clear all selected themes"
                                >
                                    <X size={14} />
                                </button>
                            )}
                            <ChevronDown size={16} className={`text-slate-400 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`} />
                        </div>
                    </div>

                    {isDropdownOpen && (
                        <div
                            className="absolute z-50 top-full left-0 w-full mt-2 bg-[#1a1a2e] border border-slate-700 rounded-lg shadow-2xl max-h-[450px] flex flex-col overflow-hidden"
                            onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                    e.stopPropagation();
                                    setIsDropdownOpen(false);
                                }
                            }}
                        >
                            {/* Category Filters (Browser Tabs inside Selector) */}
                            <div className="flex bg-[#111118] p-1 border-b border-slate-700/50 text-[11px] font-medium">
                                {["all", ...CATEGORIES].map(cat => (
                                    <button 
                                        key={cat}
                                        type="button"
                                        onClick={() => setActiveCategory(cat)}
                                        className={`flex-1 py-1.5 px-2 rounded capitalize transition-colors ${activeCategory === cat ? 'bg-blue-500/20 text-blue-400' : 'text-slate-400 hover:text-slate-300'}`}
                                    >
                                        {cat.replace('-', ' ')}
                                    </button>
                                ))}
                            </div>
                            {/* Actions & Search */}
                            <div className="p-2 border-b border-slate-700/50 bg-[#1a1a2e] flex flex-col gap-2">
                                <div className="flex justify-between items-center px-1">
                                    <span className="text-xs text-slate-400">
                                        {filteredConfigs.length} available{selectedThemeIds.length > 0 ? ` · ${selectedThemeIds.length} selected` : ""}
                                    </span>
                                    <div className="flex gap-2">
                                        <button type="button" onClick={handleSelectAll} className="text-[11px] font-semibold text-blue-400 hover:text-blue-300 bg-blue-500/10 px-2 py-1 rounded transition-colors">Select All</button>
                                        <button type="button" onClick={handleDeselectAll} className="text-[11px] font-semibold text-slate-300 hover:text-white bg-slate-700/50 px-2 py-1 rounded transition-colors">Deselect All</button>
                                    </div>
                                </div>
                                <div className="relative">
                                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 w-3.5 h-3.5" />
                                    <input 
                                        ref={searchInputRef}
                                        type="text" 
                                        placeholder="Search theme, sector, or ticker (e.g. Bank, RELIANCE)..." 
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        className="w-full bg-[#111118] border border-slate-700 rounded py-1.5 pl-8 pr-8 text-sm text-white focus:outline-none focus:border-blue-500 transition-colors"
                                    />
                                    {searchQuery && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setSearchQuery("");
                                                searchInputRef.current?.focus();
                                            }}
                                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 transition-colors"
                                            aria-label="Clear theme search"
                                        >
                                            <X size={14} />
                                        </button>
                                    )}
                                </div>
                            </div>
                            {/* List */}
                            <div className="overflow-y-auto flex-1 p-1">
                                {filteredConfigs.length === 0 ? (
                                    <div className="py-8 px-4 text-center text-xs text-slate-400">
                                        <p>No themes match &ldquo;{searchQuery.trim()}&rdquo;.</p>
                                        {searchQuery && (
                                            <button
                                                type="button"
                                                onClick={() => setSearchQuery("")}
                                                className="mt-2 text-blue-400 hover:text-blue-300 underline font-medium"
                                            >
                                                Clear search
                                            </button>
                                        )}
                                    </div>
                                ) : (
                                    filteredConfigs.map((config) => {
                                        const isChecked = selectedThemeIds.includes(config.id);
                                        const count = themeTickerIndex.get(config.id)?.size ?? 0;
                                        return (
                                            <button
                                                key={config.id}
                                                type="button"
                                                onClick={() => toggleTheme(config.id)}
                                                className={`w-full text-left px-2.5 py-2 text-sm rounded flex items-center justify-between gap-3 group transition-colors ${
                                                    isChecked
                                                        ? "bg-blue-500/15 text-blue-300"
                                                        : "text-slate-300 hover:bg-blue-500/10 hover:text-blue-300"
                                                }`}
                                            >
                                                <div className="flex items-center gap-2.5 min-w-0">
                                                    <span
                                                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                                            isChecked
                                                                ? "bg-blue-500 border-blue-400 text-white"
                                                                : "border-slate-600 bg-slate-900/80 group-hover:border-blue-400/60"
                                                        }`}
                                                        aria-hidden="true"
                                                    >
                                                        {isChecked && <Check size={11} strokeWidth={3} />}
                                                    </span>
                                                    <span className="truncate font-medium">{config.title}</span>
                                                </div>
                                                <div className="flex items-center gap-2 shrink-0">
                                                    <span className="text-[10px] font-mono text-slate-500">
                                                        {count} stocks
                                                    </span>
                                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/80 text-slate-400 uppercase tracking-wide">
                                                        {config.category === "broad-market" ? "Broad" : config.category === "sectors" ? "Sector" : "Industry"}
                                                    </span>
                                                </div>
                                            </button>
                                        );
                                    })
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {viewMode !== "unified" && (
                    <>
                        {/* Sector Sorting */}
                        <div className="flex flex-col gap-1.5 min-w-[180px]">
                            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Sort Sectors By</label>
                            <div className="flex bg-[#1a1a2e] border border-slate-700/60 rounded-md">
                                <select 
                                    value={sectorSortCol}
                                    onChange={(e) => setSectorSortCol(e.target.value as keyof PerformanceRow)}
                                    className="bg-transparent text-sm text-slate-200 px-3 py-2 flex-1 focus:outline-none appearance-none cursor-pointer"
                                >
                                    {METRIC_CONFIG.map(opt => (
                                        <option key={opt.value} value={opt.value} className="bg-[#111118]">{opt.label}</option>
                                    ))}
                                </select>
                                <button 
                                    onClick={() => setSectorSortDesc(!sectorSortDesc)}
                                    className="px-3 border-l border-slate-700/60 text-slate-400 hover:text-white transition-colors flex items-center justify-center bg-slate-800/50"
                                    title="Toggle sort direction"
                                >
                                    {sectorSortDesc ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
                                </button>
                            </div>
                        </div>

                        {/* Stock Sorting */}
                        <div className="flex flex-col gap-1.5 min-w-[180px]">
                            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Sort Stocks By</label>
                            <div className="flex bg-[#1a1a2e] border border-slate-700/60 rounded-md">
                                <select 
                                    value={stockSortCol}
                                    onChange={(e) => setStockSortCol(e.target.value as keyof ConstituentPerformance)}
                                    className="bg-transparent text-sm text-slate-200 px-3 py-2 flex-1 focus:outline-none appearance-none cursor-pointer"
                                >
                                    {METRIC_CONFIG.map(opt => (
                                        <option key={opt.stockValue} value={opt.stockValue} className="bg-[#111118]">{opt.label}</option>
                                    ))}
                                    <option value="deliv_pct" className="bg-[#111118]">Delivery %</option>
                                    <option value="deliv_streak" className="bg-[#111118]">Deliv Streak</option>
                                </select>
                                <button 
                                    onClick={() => setStockSortDesc(!stockSortDesc)}
                                    className="px-3 border-l border-slate-700/60 text-slate-400 hover:text-white transition-colors flex items-center justify-center bg-slate-800/50"
                                    title="Toggle sort direction"
                                >
                                    {stockSortDesc ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
                                </button>
                            </div>
                        </div>
                    </>
                )}

                {/* Column Selector */}
                <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Columns</label>
                    <ColumnPickerDropdown
                        buttonLabel="Columns"
                        ariaLabel="Customize Stocks Master columns"
                        accentColor="blue"
                        options={STOCKS_MASTER_COLUMN_OPTIONS}
                        visibility={visibleColumnMap}
                        onToggle={toggleColumn}
                        onSelectAll={() => setVisibleColumns([...ALL_STOCKS_MASTER_COL_KEYS])}
                        onSelectNone={() => setVisibleColumns([])}
                        onResetDefaults={() => setVisibleColumns([...DEFAULT_STOCKS_MASTER_COLS])}
                    />
                </div>

                {/* Actions & 3-Way Mode Switcher */}
                <div className="flex items-center gap-3 pb-1 ml-auto flex-wrap">
                    <CopyWatchlistButton
                        getTickers={getStocksMasterTickers}
                        label="Copy Tickers (TV)"
                        className="h-[38px]"
                    />

                    <button
                        onClick={resetDefaults}
                        className="text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors bg-[#1a1a2e] border border-slate-700/60 rounded-md px-3 py-2 flex items-center h-[38px]"
                        title="Reset all settings to default"
                    >
                        Reset Defaults
                    </button>

                    {/* 3-Way View Toggle */}
                    <div className="flex bg-[#1a1a2e] border border-slate-700/60 rounded-md p-1 h-[38px]">
                        <button
                            onClick={() => setViewMode("grid")}
                            className={`p-1.5 rounded transition-colors ${viewMode === "grid" ? "bg-blue-500/20 text-blue-400 font-semibold" : "text-slate-500 hover:text-slate-300"}`}
                            title="Sector Cards Grid View"
                        >
                            <LayoutGrid size={16} />
                        </button>
                        <button
                            onClick={() => setViewMode("stack")}
                            className={`p-1.5 rounded transition-colors ${viewMode === "stack" ? "bg-blue-500/20 text-blue-400 font-semibold" : "text-slate-500 hover:text-slate-300"}`}
                            title="Grouped Sectors Stack View"
                        >
                            <List size={16} />
                        </button>
                        <button
                            onClick={() => setViewMode("unified")}
                            className={`p-1.5 rounded transition-colors ${viewMode === "unified" ? "bg-blue-500/20 text-blue-400 font-semibold" : "text-slate-500 hover:text-slate-300"}`}
                            title="Unified All-Stocks Flat Table Mode"
                        >
                            <Table2 size={16} />
                        </button>
                    </div>

                    {selectedThemeIds.length > 0 && (
                        <button
                            onClick={clearSelection}
                            className="text-xs text-slate-500 hover:text-red-400 underline transition-colors"
                        >
                            Clear All
                        </button>
                    )}

                    <div className="h-[38px]">
                        <CaptureScreenshot 
                            targetRef={captureRef} 
                            filename="Stocks_Master"
                            label="Screenshot"
                        />
                    </div>
                </div>
            </div>

            {/* Quick Funnel & IPO Filters Bar (Available in All Views, Highlighted in Unified Table) */}
            <div className="flex flex-wrap items-center justify-between gap-4 bg-[#111118]/80 p-3 rounded-xl border border-slate-800/80">
                {/* Step 1 & Step 2 RS Funnel Pills */}
                <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mr-1">RS Funnel:</span>
                    <button
                        onClick={() => setFunnelFilter("all")}
                        className={`px-2.5 py-1 rounded text-xs font-semibold transition-all cursor-pointer ${
                            funnelFilter === "all"
                                ? "bg-blue-600 text-white shadow-sm shadow-blue-900"
                                : "bg-slate-800/60 text-slate-400 hover:text-slate-200 border border-slate-700/50"
                        }`}
                    >
                        All Setups
                    </button>
                    <button
                        onClick={() => setFunnelFilter("rs80")}
                        className={`px-2.5 py-1 rounded text-xs font-semibold transition-all cursor-pointer inline-flex items-center gap-1 ${
                            funnelFilter === "rs80"
                                ? "bg-cyan-600 text-white shadow-sm shadow-cyan-900"
                                : "bg-slate-800/60 text-cyan-400 hover:text-cyan-300 border border-cyan-800/40"
                        }`}
                        title="Isolate Top 20% Alpha Leaders with RS Rating >= 80"
                    >
                        <span>RS Rating ≥ 80 (Top 20%)</span>
                    </button>
                    <button
                        onClick={() => setFunnelFilter("rs_lead")}
                        className={`px-2.5 py-1 rounded text-xs font-semibold transition-all cursor-pointer inline-flex items-center gap-1 ${
                            funnelFilter === "rs_lead"
                                ? "bg-blue-600 text-white shadow-sm shadow-blue-900"
                                : "bg-slate-800/60 text-blue-300 hover:text-blue-200 border border-blue-800/40"
                        }`}
                        title="Isolate stocks where Absolute RS Line has made a 52W High ahead of price breakout"
                    >
                        <Sparkles size={12} className="opacity-80" />
                        <span>RS Line Leading Price</span>
                    </button>
                    <button
                        onClick={() => setFunnelFilter("rs90")}
                        className={`px-2.5 py-1 rounded text-xs font-semibold transition-all cursor-pointer ${
                            funnelFilter === "rs90"
                                ? "bg-emerald-600 text-white shadow-sm shadow-emerald-900"
                                : "bg-slate-800/60 text-emerald-400 hover:text-emerald-300 border border-emerald-800/40"
                        }`}
                        title="Top 10% Elite RS Ratings (90-99)"
                    >
                        Elite 90+ RS
                    </button>
                </div>

                {/* Stock Search & IPO / Page Size Controls */}
                <div className="flex items-center gap-3 flex-wrap">
                    <div className="relative min-w-[210px]">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" size={13} />
                        <input
                            type="text"
                            placeholder="Search stocks or themes..."
                            value={stockSearchQuery}
                            onChange={(e) => setStockSearchQuery(e.target.value)}
                            aria-label="Search stocks or themes"
                            className="w-full bg-slate-900/70 border border-slate-700/60 rounded-lg py-1 pl-8 pr-7 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
                        />
                        {stockSearchQuery && (
                            <button
                                type="button"
                                onClick={() => setStockSearchQuery("")}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
                                aria-label="Clear stock search"
                            >
                                <X size={12} />
                            </button>
                        )}
                    </div>

                    {/* Granular IPO Listing Tiers Multi-Select Popover */}
                    <IpoListingTiersPopover
                        activeTiers={ipoTiers}
                        onChange={setIpoTiers}
                        tierCounts={ipoTierCounts}
                    />

                    {/* Page Size in Unified View */}
                    {viewMode === "unified" && (
                        <div className="flex items-center gap-1 text-xs text-slate-400">
                            <span className="text-[10px] uppercase text-slate-500">Show:</span>
                            {[50, 100, 250, 0].map(sz => (
                                <button
                                    key={sz}
                                    onClick={() => setPageSize(sz)}
                                    className={`px-1.5 py-0.5 rounded text-[11px] ${
                                        pageSize === sz ? "bg-blue-500/20 text-blue-300 font-bold" : "hover:text-slate-200"
                                    }`}
                                >
                                    {sz === 0 ? "All" : sz}
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {/* Delivery Streak Threshold, Run Length & Quality Filters */}
                <div className="w-full pt-2 border-t border-slate-800/70 flex flex-wrap items-center justify-between gap-2">
                    <DeliveryStreakFilterBar
                        value={streakFilter}
                        onChange={setStreakFilter}
                        compact
                    />
                </div>
            </div>


            {/* Display Area: Mode 1 (Sector Grid), Mode 2 (Grouped Stack), or Mode 3 (Unified All-Stocks Table) */}
            {viewMode === "unified" ? (
                /* ═══════════════════════════════════════════════════════════════════
                   MODE 3: UNIFIED ALL-STOCKS FLAT MASTER TABLE
                   ═══════════════════════════════════════════════════════════════════ */
                unifiedStocks.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-20 px-4 text-center border border-dashed border-slate-700/50 rounded-xl">
                        <div className="w-16 h-16 rounded-full bg-slate-800/50 flex items-center justify-center mb-4 text-slate-500">
                            <CheckSquare size={24} />
                        </div>
                        <h3 className="text-lg font-medium text-slate-300 mb-2">No Matching Stocks Found</h3>
                        <p className="text-slate-500 text-sm max-w-md">
                            Try adjusting your search query, clearing theme filters, or resetting the RS Funnel / IPO filters.
                        </p>
                    </div>
                ) : (
                    <div ref={captureRef} className="bg-[#111118] border border-[#1e1e2e] rounded-xl overflow-hidden shadow-xl">
                        {/* Table Telemetry Header */}
                        <div className="bg-slate-900/90 px-4 py-3 border-b border-slate-800 flex justify-between items-center text-xs text-slate-400">
                            <div className="flex items-center gap-2">
                                <span className="font-bold text-slate-200">Unified All-Stocks Leaderboard</span>
                                <span>•</span>
                                <span>Showing {displayedUnifiedStocks.length} of {unifiedStocks.length} qualifying stocks</span>
                            </div>
                            <div className="flex items-center gap-2 font-mono text-[11px] text-slate-500">
                                <span>Sorted by: {unifiedSortCol} ({unifiedSortDesc ? "Desc" : "Asc"})</span>
                            </div>
                        </div>

                        {/* Flat Table */}
                        <div className="overflow-x-auto">
                            <table className="w-full text-xs text-left whitespace-nowrap">
                                <thead className="text-slate-400 bg-slate-900 text-[11px] uppercase tracking-wider select-none border-b border-slate-800 font-semibold sticky top-0 z-20">
                                    <tr>
                                        <th className="px-3 py-3 w-10 text-center text-slate-600 font-mono">#</th>
                                        <th 
                                            className="px-4 py-3 cursor-pointer hover:text-white transition-colors"
                                            onClick={() => handleUnifiedSort("ticker")}
                                        >
                                            <div className="inline-flex items-center gap-1.5">
                                                <span>Stock</span>
                                                {unifiedSortCol === "ticker" ? (
                                                    <span className="shrink-0 leading-none text-cyan-400 font-bold">{unifiedSortDesc ? "▼" : "▲"}</span>
                                                ) : (
                                                    <ArrowUpDown size={12} className="shrink-0 text-slate-600" />
                                                )}
                                            </div>
                                        </th>
                                        <th 
                                            className="px-4 py-3 cursor-pointer hover:text-white transition-colors"
                                            onClick={() => handleUnifiedSort("theme")}
                                        >
                                            <div className="inline-flex items-center gap-1.5">
                                                <span>Sector / Theme</span>
                                                {unifiedSortCol === "theme" ? (
                                                    <span className="shrink-0 leading-none text-cyan-400 font-bold">{unifiedSortDesc ? "▼" : "▲"}</span>
                                                ) : (
                                                    <ArrowUpDown size={12} className="shrink-0 text-slate-600" />
                                                )}
                                            </div>
                                        </th>
                                        {visibleColumns.includes("ibd_rs_rating") && (
                                            <th 
                                                className="px-4 py-3 text-center cursor-pointer hover:text-white transition-colors"
                                                onClick={() => handleUnifiedSort("ibd_rs_rating")}
                                                title="Click to sort by 1-99 Relative Strength Percentile Rating"
                                            >
                                                <div className="inline-flex items-center justify-center gap-1.5">
                                                    <span>RS Rating</span>
                                                    {unifiedSortCol === "ibd_rs_rating" ? (
                                                        <span className="shrink-0 leading-none text-cyan-400 font-bold">{unifiedSortDesc ? "▼" : "▲"}</span>
                                                    ) : (
                                                        <ArrowUpDown size={12} className="shrink-0 text-slate-600" />
                                                    )}
                                                </div>
                                            </th>
                                        )}
                                        {visibleColumns.includes("rs_lead_breakout") && (
                                            <th 
                                                className="px-4 py-3 text-center cursor-pointer hover:text-white transition-colors"
                                                onClick={() => handleUnifiedSort("rs_lead_breakout")}
                                                title="Click to sort by RS Line 52-Week Lead Breakout Status"
                                            >
                                                <div className="inline-flex items-center justify-center gap-1.5">
                                                    <span>RS Lead</span>
                                                    {unifiedSortCol === "rs_lead_breakout" ? (
                                                        <span className="shrink-0 leading-none text-cyan-400 font-bold">{unifiedSortDesc ? "▼" : "▲"}</span>
                                                    ) : (
                                                        <ArrowUpDown size={12} className="shrink-0 text-slate-600" />
                                                    )}
                                                </div>
                                            </th>
                                        )}
                                        {visibleColumns.includes("listing_days") && (
                                            <th 
                                                className="px-4 py-3 text-center cursor-pointer hover:text-white transition-colors"
                                                onClick={() => handleUnifiedSort("listing_days")}
                                                title="Click to sort by Listing Age (Trading Days)"
                                            >
                                                <div className="inline-flex items-center justify-center gap-1.5">
                                                    <span>Listing Age</span>
                                                    {unifiedSortCol === "listing_days" ? (
                                                        <span className="shrink-0 leading-none text-cyan-400 font-bold">{unifiedSortDesc ? "▼" : "▲"}</span>
                                                    ) : (
                                                        <ArrowUpDown size={12} className="shrink-0 text-slate-600" />
                                                    )}
                                                </div>
                                            </th>
                                        )}

                                        {/* Dynamic Metric Columns */}
                                        {METRIC_CONFIG.filter(opt => visibleColumns.includes(opt.stockValue) && opt.stockValue !== "ibd_rs_rating").map(opt => (
                                            <th 
                                                key={opt.stockValue} 
                                                className="px-3 py-3 text-right cursor-pointer hover:text-white transition-colors"
                                                onClick={() => handleUnifiedSort(opt.stockValue)}
                                            >
                                                <div className="inline-flex items-center justify-end gap-1.5">
                                                    <span>{opt.label}</span>
                                                    {unifiedSortCol === opt.stockValue ? (
                                                        <span className="shrink-0 leading-none text-cyan-400 font-bold">{unifiedSortDesc ? "▼" : "▲"}</span>
                                                    ) : (
                                                        <ArrowUpDown size={12} className="shrink-0 text-slate-600" />
                                                    )}
                                                </div>
                                            </th>
                                        ))}
                                        {visibleColumns.includes("deliv_pct") && (
                                            <th 
                                                className="px-3 py-3 text-right cursor-pointer hover:text-white transition-colors"
                                                onClick={() => handleUnifiedSort("deliv_pct")}
                                                title="Click to sort by Daily Delivery Volume Percentage"
                                            >
                                                <div className="inline-flex items-center justify-end gap-1.5">
                                                    <span>Delivery %</span>
                                                    {unifiedSortCol === "deliv_pct" ? (
                                                        <span className="shrink-0 leading-none text-cyan-400 font-bold">{unifiedSortDesc ? "▼" : "▲"}</span>
                                                    ) : (
                                                        <ArrowUpDown size={12} className="shrink-0 text-slate-600" />
                                                    )}
                                                </div>
                                            </th>
                                        )}
                                        {visibleColumns.includes("deliv_streak") && (
                                            <th
                                                className="px-3 py-3 text-right cursor-pointer hover:text-white transition-colors"
                                                onClick={() => handleUnifiedSort("deliv_streak")}
                                                title={`Click to sort by consecutive Delivery % ≥ ${streakFilter.threshold}% streak`}
                                            >
                                                <div className="inline-flex items-center justify-end gap-1.5">
                                                    <span>Deliv Streak (≥{streakFilter.threshold}%)</span>
                                                    {unifiedSortCol === "deliv_streak" ? (
                                                        <span className="shrink-0 leading-none text-cyan-400 font-bold">{unifiedSortDesc ? "▼" : "▲"}</span>
                                                    ) : (
                                                        <ArrowUpDown size={12} className="shrink-0 text-slate-600" />
                                                    )}
                                                </div>
                                            </th>
                                        )}
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-800/60 font-mono">
                                    {displayedUnifiedStocks.map((stock, idx) => {
                                        const ibdBadge = getIbdBadgeStyle(stock.perf?.ibd_rs_rating);
                                        const isLead = stock.perf?.rs_lead_breakout;
                                        const isIpo = stock.perf?.is_ipo;
                                        const days = stock.perf?.listing_days;
                                        const ipoBadge = getIpoBadgeStyle(days, isIpo);

                                        return (
                                            <tr key={`${stock.ticker}-${idx}`} className="hover:bg-slate-800/40 transition-colors">
                                                <td className="px-3 py-2.5 text-center text-slate-600 text-xs">
                                                    {idx + 1}
                                                </td>
                                                <td className="px-4 py-2.5 font-bold font-sans">
                                                    <div className="flex items-center gap-2">
                                                        <a 
                                                            href={makeTradingViewUrl(stock.ticker)} 
                                                            target="_blank" 
                                                            rel="noopener noreferrer" 
                                                            className="text-blue-400 hover:text-blue-300 underline font-medium transition-colors"
                                                            title={`Open ${stock.label} on TradingView`}
                                                        >
                                                            {stock.label}
                                                        </a>
                                                        {ipoBadge && (
                                                            <span 
                                                                className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold border ${ipoBadge.badgeBg} ${ipoBadge.badgeText} ${ipoBadge.badgeBorder}`} 
                                                                title={ipoBadge.tooltip}
                                                            >
                                                                {ipoBadge.label}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="px-4 py-2.5 font-sans">
                                                    <span className="px-2 py-0.5 bg-slate-800/60 text-slate-300 border border-slate-700/60 rounded text-xs font-medium">
                                                        {stock.themeTitle}
                                                    </span>
                                                </td>
                                                {visibleColumns.includes("ibd_rs_rating") && (
                                                    <td className="px-4 py-2.5 text-center">
                                                        <span className={`px-2 py-0.5 rounded text-xs font-bold font-mono inline-block border ${ibdBadge.bg} ${ibdBadge.text} ${ibdBadge.border}`}>
                                                            {ibdBadge.label}
                                                        </span>
                                                    </td>
                                                )}
                                                {visibleColumns.includes("rs_lead_breakout") && (
                                                    <td className="px-4 py-2.5 text-center">
                                                        {isLead ? (
                                                            <span className="px-2 py-0.5 bg-gradient-to-r from-amber-500/15 to-orange-500/15 text-amber-300 border border-amber-500/40 rounded text-[10px] font-bold font-sans inline-flex items-center gap-1 shadow-sm" title="RS Lead Breakout: Absolute RS Line at 52-week High ahead of price">
                                                                <Zap size={10} className="text-amber-400 fill-amber-400" />
                                                                <span>RS Lead</span>
                                                            </span>
                                                        ) : (
                                                            <span className="text-slate-600 text-xs">—</span>
                                                        )}
                                                    </td>
                                                )}
                                                {visibleColumns.includes("listing_days") && (
                                                    <td className="px-4 py-2.5 text-center">
                                                        {days !== undefined && days !== null ? (
                                                            <span className="text-xs font-mono text-slate-300">
                                                                {days}d
                                                            </span>
                                                        ) : (
                                                            <span className="text-slate-600 text-xs">—</span>
                                                        )}
                                                    </td>
                                                )}

                                                {/* Dynamic Metric Values */}
                                                {METRIC_CONFIG.filter(opt => visibleColumns.includes(opt.stockValue) && opt.stockValue !== "ibd_rs_rating").map(opt => {
                                                    const val = stock.perf ? getMetricValue(stock.perf as any, opt.stockValue) : null;
                                                    return (
                                                        <td key={opt.stockValue} className={`px-3 py-2.5 text-right font-medium tabular-nums ${getMetricColor(val)}`}>
                                                            {formatMetricReturn(val)}
                                                        </td>
                                                    );
                                                })}
                                                {visibleColumns.includes("deliv_pct") && (
                                                    <td className="px-3 py-2.5 text-right text-xs">
                                                        {renderDeliveryPctCell(stock.perf?.deliv_pct)}
                                                    </td>
                                                )}
                                                {visibleColumns.includes("deliv_streak") && (
                                                    <td className="px-3 py-2 text-right text-xs">
                                                        <DeliveryStreakBadge
                                                            state={computeDeliveryStreakState({
                                                                delivHist: stock.perf?.deliv_hist,
                                                                delivPct: stock.perf?.deliv_pct,
                                                                fallbackStreak: stock.perf?.deliv_streak,
                                                                volSurge: stock.perf?.vol_surge,
                                                                delivSurge: stock.perf?.deliv_surge,
                                                                threshold: streakFilter.threshold,
                                                            })}
                                                            threshold={streakFilter.threshold}
                                                            ticker={stock.ticker}
                                                        />
                                                    </td>
                                                )}
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )
            ) : (
                /* ═══════════════════════════════════════════════════════════════════
                   MODE 1 (GRID) & MODE 2 (STACKED SECTOR CARDS)
                   ═══════════════════════════════════════════════════════════════════ */
                sectorData.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-20 px-4 text-center border border-dashed border-slate-700/50 rounded-xl">
                        <div className="w-16 h-16 rounded-full bg-slate-800/50 flex items-center justify-center mb-4 text-slate-500">
                            <CheckSquare size={24} />
                        </div>
                        <h3 className="text-lg font-medium text-slate-300 mb-2">No Themes Selected</h3>
                        <p className="text-slate-500 text-sm max-w-md">
                            Use the dropdown above to select themes or sectors, or switch to Unified All-Stocks Table mode.
                        </p>
                    </div>
                ) : (
                    <div 
                        ref={captureRef} 
                        className={`bg-[#0a0a0f] p-2 rounded-xl transition-all ${
                            viewMode === "grid" 
                                ? sectorData.length === 1
                                    ? "grid grid-cols-1 gap-6"
                                    : sectorData.length === 2
                                    ? "grid grid-cols-1 xl:grid-cols-2 gap-6"
                                    : "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6"
                                : "flex flex-col gap-6"
                        }`}
                    >
                        {sectorData.map(group => {
                            const secVal = group.perf ? group.perf[sectorSortCol as keyof PerformanceRow] : null;
                            const isFiltered = (group.config.id in selectedStocksBySector) && 
                                               (selectedStocksBySector[group.config.id].length < group.allStocks.length);

                            return (
                                <div 
                                    key={group.config.id} 
                                    className={`bg-[#111118] border border-[#1e1e2e] rounded-xl flex flex-col shadow-lg transition-all ${
                                        activeSectorDropdown === group.config.id ? "z-40 relative overflow-visible" : "relative"
                                    }`}
                                >
                                    {/* Sector Header */}
                                    <div className="bg-gradient-to-r from-slate-900 to-[#111118] p-4 border-b border-slate-800 rounded-t-xl">
                                        <div className="flex justify-between items-start mb-2">
                                            <h2 className="text-base font-bold text-slate-200">{group.config.title}</h2>
                                            <div className="flex items-center gap-2">
                                                <div className={`text-sm font-semibold px-2 py-0.5 rounded ${
                                                    (secVal as number) > 0 ? "bg-emerald-500/10 text-emerald-400" : 
                                                    (secVal as number) < 0 ? "bg-red-500/10 text-red-400" : 
                                                    "bg-slate-500/10 text-slate-400"
                                                }`}>
                                                    {formatMetricReturn(secVal as number)}
                                                </div>
                                                <div className="relative" ref={activeSectorDropdown === group.config.id ? sectorStockDropdownRef : null}>
                                                    <button 
                                                        onClick={() => setActiveSectorDropdown(activeSectorDropdown === group.config.id ? null : group.config.id)}
                                                        className={`p-1.5 rounded transition-colors ${
                                                            isFiltered 
                                                            ? "bg-blue-500/20 text-blue-400 border border-blue-500/40 ring-1 ring-blue-500/20" 
                                                            : "bg-slate-800/50 text-slate-400 hover:text-slate-300"
                                                        }`}
                                                        title={isFiltered ? `Filtered (${group.stocks.length}/${group.allStocks.length} stocks)` : "Filter specific stocks"}
                                                    >
                                                        <Filter size={14} />
                                                    </button>
                                                    {activeSectorDropdown === group.config.id && (
                                                        <div className="absolute z-50 top-full right-0 mt-1.5 w-64 bg-[#16162a] border border-slate-700 rounded-xl shadow-2xl flex flex-col max-h-[320px] overflow-hidden">
                                                            {/* Dropdown Header */}
                                                            <div className="p-2.5 border-b border-slate-700/60 flex justify-between items-center bg-[#111122] shrink-0">
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className="text-xs font-semibold text-slate-200">Select Stocks</span>
                                                                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700/50">
                                                                        {group.stocks.length}/{group.allStocks.length}
                                                                    </span>
                                                                </div>
                                                                <div className="flex items-center gap-2">
                                                                    <button 
                                                                        type="button"
                                                                        onClick={() => selectAllStocksForSector(group.config.id)}
                                                                        className="text-[11px] font-semibold text-blue-400 hover:text-blue-300 transition-colors"
                                                                    >
                                                                        Select All
                                                                    </button>
                                                                    <span className="text-slate-600 text-xs">|</span>
                                                                    <button 
                                                                        type="button"
                                                                        onClick={() => deselectAllStocksForSector(group.config.id)}
                                                                        className="text-[11px] font-semibold text-slate-400 hover:text-red-400 transition-colors"
                                                                    >
                                                                        Clear
                                                                    </button>
                                                                </div>
                                                            </div>
                                                            {/* Scrollable Stock List */}
                                                            <div className="overflow-y-auto p-1.5 flex-1 overscroll-contain max-h-[260px] divide-y divide-slate-800/30">
                                                                {group.allStocks.map(s => {
                                                                    const isSelected = group.stocks.some(x => x.ticker === s.ticker);
                                                                    const ibdRating = s.perf?.ibd_rs_rating;
                                                                    return (
                                                                        <label 
                                                                            key={s.ticker} 
                                                                            className="flex items-center justify-between gap-2 px-2 py-1.5 hover:bg-white/5 rounded-lg cursor-pointer group transition-colors select-none"
                                                                        >
                                                                            <div className="flex items-center gap-2 min-w-0">
                                                                                <input 
                                                                                    type="checkbox" 
                                                                                    checked={isSelected}
                                                                                    onChange={() => toggleStockForSector(group.config.id, s.ticker, group.allStocks.map(x => x.ticker))}
                                                                                    className="rounded border-slate-600 bg-slate-800 text-blue-500 focus:ring-blue-500/30 w-3.5 h-3.5 cursor-pointer"
                                                                                />
                                                                                <span className="text-xs text-slate-300 font-mono group-hover:text-white truncate">
                                                                                    {s.label}
                                                                                </span>
                                                                            </div>
                                                                            {ibdRating !== undefined && ibdRating !== null && (
                                                                                <span className="text-[10px] font-mono text-slate-400 font-medium shrink-0">
                                                                                    RS {ibdRating}
                                                                                </span>
                                                                            )}
                                                                        </label>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
                                            <span>Sorted by {sectorSortCol}</span>
                                            <span>
                                                {group.stocks.length === group.allStocks.length 
                                                    ? `${group.stocks.length} Stocks` 
                                                    : `${group.stocks.length} of ${group.allStocks.length} Stocks`}
                                            </span>
                                        </div>
                                    </div>

                                    {/* Stocks Table */}
                                    <div className="flex-1 overflow-x-auto rounded-b-xl">
                                        <table className="w-full text-xs text-left whitespace-nowrap">
                                            <thead className="text-slate-500 bg-slate-900/50 font-semibold border-b border-slate-800">
                                                <tr>
                                                    <th className="px-4 py-2">Stock</th>
                                                    {visibleColumns.includes("ibd_rs_rating") && (
                                                        <th className="px-3 py-2 text-center">RS Rating</th>
                                                    )}
                                                    {visibleColumns.includes("rs_lead_breakout") && (
                                                        <th className="px-3 py-2 text-center">RS Lead</th>
                                                    )}
                                                    {visibleColumns.includes("listing_days") && (
                                                        <th className="px-3 py-2 text-center">Listing Age</th>
                                                    )}
                                                    {/* Dynamic Headers */}
                                                    {METRIC_CONFIG.filter(opt => visibleColumns.includes(opt.stockValue) && opt.stockValue !== "ibd_rs_rating").map(opt => (
                                                        <th key={opt.stockValue} className="px-3 py-2 text-right">{opt.label}</th>
                                                    ))}
                                                    {visibleColumns.includes("deliv_pct") && (
                                                        <th className="px-3 py-2 text-right">Delivery %</th>
                                                    )}
                                                    {visibleColumns.includes("deliv_streak") && (
                                                        <th className="px-3 py-2 text-right">Deliv Streak (≥{streakFilter.threshold}%)</th>
                                                    )}
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-800/60 font-mono">
                                                {group.stocks.map((stock) => {
                                                    const ibdBadge = getIbdBadgeStyle(stock.perf?.ibd_rs_rating);
                                                    const isLead = stock.perf?.rs_lead_breakout;
                                                    const isIpo = stock.perf?.is_ipo;
                                                    const days = stock.perf?.listing_days;
                                                    const ipoBadge = getIpoBadgeStyle(days, isIpo);

                                                    return (
                                                        <tr key={stock.ticker} className="hover:bg-white/[0.02] transition-colors">
                                                            <td className="px-4 py-2 font-sans">
                                                                <div className="flex items-center gap-1.5">
                                                                    <a href={makeTradingViewUrl(stock.ticker)} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:text-blue-300 underline font-medium transition-colors">
                                                                        {stock.label}
                                                                    </a>
                                                                    {ipoBadge && (
                                                                        <span 
                                                                            className={`px-1 py-0.2 rounded text-[9px] font-mono border ${ipoBadge.badgeBg} ${ipoBadge.badgeText} ${ipoBadge.badgeBorder}`}
                                                                            title={ipoBadge.tooltip}
                                                                        >
                                                                            {ipoBadge.label}
                                                                        </span>
                                                                    )}
                                                                    {isLead && (
                                                                        <span className="text-[10px] text-cyan-400" title="RS Line Leading Price">
                                                                            ★
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </td>
                                                            {visibleColumns.includes("ibd_rs_rating") && (
                                                                <td className="px-3 py-2 text-center">
                                                                    <span className={`px-1.5 py-0.5 rounded text-[11px] font-bold border ${ibdBadge.bg} ${ibdBadge.text} ${ibdBadge.border}`}>
                                                                        {ibdBadge.label}
                                                                    </span>
                                                                </td>
                                                            )}
                                                            {visibleColumns.includes("rs_lead_breakout") && (
                                                                <td className="px-3 py-2 text-center">
                                                                    {isLead ? (
                                                                        <span className="px-1.5 py-0.5 bg-gradient-to-r from-amber-500/15 to-orange-500/15 text-amber-300 border border-amber-500/40 rounded text-[9px] font-bold font-sans inline-flex items-center gap-0.5 shadow-sm" title="RS Lead Breakout: Absolute RS Line at 52-week High ahead of price">
                                                                            <Zap size={9} className="text-amber-400 fill-amber-400" />
                                                                            <span>Lead</span>
                                                                        </span>
                                                                    ) : (
                                                                        <span className="text-slate-600 text-xs">—</span>
                                                                    )}
                                                                </td>
                                                            )}
                                                            {visibleColumns.includes("listing_days") && (
                                                                <td className="px-3 py-2 text-center text-xs font-mono text-slate-300">
                                                                    {days !== undefined && days !== null ? `${days}d` : "—"}
                                                                </td>
                                                            )}
                                                            {/* Dynamic Cells */}
                                                            {METRIC_CONFIG.filter(opt => visibleColumns.includes(opt.stockValue) && opt.stockValue !== "ibd_rs_rating").map(opt => {
                                                                const val = stock.perf ? getMetricValue(stock.perf as any, opt.stockValue) : null;
                                                                return (
                                                                    <td key={opt.stockValue} className={`px-3 py-2 text-right ${getMetricColor(val)}`}>
                                                                        {formatMetricReturn(val)}
                                                                    </td>
                                                                );
                                                            })}
                                                            {visibleColumns.includes("deliv_pct") && (
                                                                <td className="px-3 py-2 text-right">
                                                                    {renderDeliveryPctCell(stock.perf?.deliv_pct)}
                                                                </td>
                                                            )}
                                                            {visibleColumns.includes("deliv_streak") && (
                                                                <td className="px-3 py-1.5 text-right">
                                                                    <DeliveryStreakBadge
                                                                        state={computeDeliveryStreakState({
                                                                            delivHist: stock.perf?.deliv_hist,
                                                                            delivPct: stock.perf?.deliv_pct,
                                                                            fallbackStreak: stock.perf?.deliv_streak,
                                                                            volSurge: stock.perf?.vol_surge,
                                                                            delivSurge: stock.perf?.deliv_surge,
                                                                            threshold: streakFilter.threshold,
                                                                        })}
                                                                        threshold={streakFilter.threshold}
                                                                        ticker={stock.ticker}
                                                                    />
                                                                </td>
                                                            )}
                                                        </tr>
                                                    );
                                                })}
                                                {group.stocks.length === 0 && (() => {
                                                    const renderedColCount = 1 
                                                        + (visibleColumns.includes("ibd_rs_rating") ? 1 : 0)
                                                        + (visibleColumns.includes("rs_lead_breakout") ? 1 : 0)
                                                        + (visibleColumns.includes("listing_days") ? 1 : 0)
                                                        + (visibleColumns.includes("deliv_pct") ? 1 : 0)
                                                        + (visibleColumns.includes("deliv_streak") ? 1 : 0)
                                                        + METRIC_CONFIG.filter(opt => visibleColumns.includes(opt.stockValue) && opt.stockValue !== "ibd_rs_rating").length;

                                                    const hasActiveCardFilters =
                                                        stockSearchQuery.trim().length > 0 ||
                                                        funnelFilter !== "all" ||
                                                        streakFilter.minStreak > 0 ||
                                                        streakFilter.volConfirmedOnly ||
                                                        streakFilter.risingOnly ||
                                                        Object.values(ipoTiers).some((v) => !v);

                                                    return (
                                                        <tr>
                                                            <td colSpan={renderedColCount} className="px-4 py-8 text-center text-slate-500 font-sans text-xs">
                                                                {group.allStocks.length > 0 ? (
                                                                    <div className="flex flex-col items-center gap-1.5">
                                                                        <span>No stocks selected for this theme.</span>
                                                                        <button 
                                                                            type="button"
                                                                            onClick={() => selectAllStocksForSector(group.config.id)}
                                                                            className="text-blue-400 hover:text-blue-300 underline font-medium"
                                                                        >
                                                                            Show all {group.allStocks.length} stocks
                                                                        </button>
                                                                    </div>
                                                                ) : hasActiveCardFilters ? (
                                                                    <div className="flex flex-col items-center gap-1.5">
                                                                        <span className="text-slate-400">No stocks match current filters.</span>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setStockSearchQuery("");
                                                                                setFunnelFilter("all");
                                                                                setStreakFilter(DEFAULT_DELIVERY_STREAK_FILTER);
                                                                                setIpoTiers({ ...DEFAULT_IPO_TIERS });
                                                                            }}
                                                                            className="text-blue-400 hover:text-blue-300 underline font-medium"
                                                                        >
                                                                            Clear stock filters
                                                                        </button>
                                                                    </div>
                                                                ) : (
                                                                    <span className="italic text-slate-600">No constituent data available</span>
                                                                )}
                                                            </td>
                                                        </tr>
                                                    );
                                                })()}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )
            )}
        </div>
    );
}
