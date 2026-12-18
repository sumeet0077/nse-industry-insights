"use client";

import { AgGridReact } from "ag-grid-react";
import { useMemo, useState, useRef, useEffect, useCallback } from "react";
import type { ColDef, ValueFormatterParams, CellClassParams, IRowNode, SelectionChangedEvent } from "ag-grid-community";
import { AllCommunityModule, ModuleRegistry, themeQuartz } from "ag-grid-community";
import { PerformanceRow, MarketStatus, AllThemesBreadthMap, ThemeBreadthSummaryMetrics, DailyBreadthHistory1Y, SwingHorizon, ConstituentPerformanceMap } from "@/types";
import { ALL_CONFIGS, METRIC_CONFIG } from "@/lib/config";
import { formatMetricReturn } from "@/lib/metrics";
import { makeTradingViewUrl, resolveDataKey, resolveMarketStatusEntry } from "@/lib/utils";
import {
    computeExpansionOdds,
    classifyRegimeTS,
    lookupThemeBreadth,
    augmentThemeRow,
} from "@/lib/themeMetrics";
import { CategoryFilter, getCategoryForTitle } from "@/components/common/CategoryFilter";
import { ColumnPickerDropdown, type ColumnPickerOption } from "@/components/common/ColumnPickerDropdown";
import { ChevronDown, AlertCircle, Search, X, CheckSquare, ExternalLink, BarChart2, TrendingUp, Layers, Zap, Calendar, RotateCcw, Clock, Sparkles, BookOpen, Info, Waves, Flame } from "lucide-react";
import { CaptureScreenshot } from "@/components/common/CaptureScreenshot";
import { CopyWatchlistButton } from "@/components/common/CopyWatchlistButton";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { GAINER_TIMEFRAMES, GainerTimeframe } from "@/lib/metrics";
import {
    classifySwingTiming,
    getEmpiricalStats,
    getSwingTimingStats,
    formatNoiseAndStop,
    SWING_TIMING_CONFIGS,
    REGIME_CONFIGS,
    getSwingTimingLabel,
    getRegimeLabel,
    stripLeadingEmoji,
    UNIFIED_WAVE_CONCEPTS,
    getUnifiedWaveSignal,
    getUnifiedWaveLabel,
    ConstituentLeader,
    getTopConstituentLeaders,
} from "@/lib/swingTiming";
import { UnifiedWaveConcept } from "@/types";
export { REGIME_CONFIGS };
import { SectorSwingCandidatesDrawer } from "@/components/drawers/SectorSwingCandidatesDrawer";
import { WaveConceptGuideDrawer } from "@/components/drawers/WaveConceptGuideDrawer";
import { ThemeWaveContext } from "@/lib/data";

ModuleRegistry.registerModules([AllCommunityModule]);

export type HeatmapViewMode = "returns" | "breadth" | "combined" | "forecaster";

interface PerformanceHeatmapProps {
    data: PerformanceRow[];
    globalLatestDate?: string | null;
    marketStatus?: MarketStatus;
    breadthMetrics?: AllThemesBreadthMap;
    availableDates?: string[];
    waveContext?: Record<string, ThemeWaveContext>;
    topLeadersMap?: Record<string, ConstituentLeader[]>;
}

const myTheme = themeQuartz.withParams({
    backgroundColor: "#111118",
    foregroundColor: "#e2e8f0",
    headerBackgroundColor: "#0d0d14",
    headerTextColor: "#94a3b8",
    borderColor: "#1e1e2e",
    rowHoverColor: "#1a1a2e",
    fontFamily: "Inter, sans-serif",
    fontSize: 13,
    headerFontSize: 12,
    oddRowBackgroundColor: "#0f0f17",
});

function getHeatmapStyle(params: CellClassParams): { [key: string]: string } | undefined {
    if (!params.value && params.value !== 0) return undefined;
    const v = Number(params.value);
    if (isNaN(v)) return undefined;

    const intensity = Math.min(Math.abs(v) / 30, 1);
    if (v > 0) {
        return {
            backgroundColor: `rgba(34, 197, 94, ${0.1 + intensity * 0.35})`,
            color: "#4ade80",
            fontWeight: "500",
        };
    } else if (v < 0) {
        return {
            backgroundColor: `rgba(239, 68, 68, ${0.1 + intensity * 0.35})`,
            color: "#f87171",
            fontWeight: "500",
        };
    }
    return { color: "#94a3b8" };
}

function getBreadthHeatmapStyle(params: CellClassParams): { [key: string]: string } | undefined {
    if (params.value === null || params.value === undefined || params.value === "") return undefined;
    const v = Number(params.value);
    if (isNaN(v)) return undefined;

    if (v >= 50) {
        const intensity = (v - 50) / 50; // 0 to 1
        return {
            backgroundColor: `rgba(34, 197, 94, ${0.1 + intensity * 0.35})`,
            color: "#4ade80",
            fontWeight: "500",
        };
    } else {
        const intensity = (50 - v) / 50; // 0 to 1
        return {
            backgroundColor: `rgba(239, 68, 68, ${0.1 + intensity * 0.35})`,
            color: "#f87171",
            fontWeight: "500",
        };
    }
}

function returnFormatter(params: ValueFormatterParams): string {
    return formatMetricReturn(params.value == null || params.value === "" ? undefined : Number(params.value));
}

const returnColumns = METRIC_CONFIG.map(m => m.label);

const TIMEFRAME_TO_METRIC_COL: Record<GainerTimeframe, string> = {
    "1D": "1 Day",
    "1W": "1 Week",
    "1M": "1 Month",
    "3M": "3 Months",
    "6M": "6 Months",
    "YTD": "YTD",
    "1Y": "1 Year",
};

const PERIODIC_RS_COLUMNS = ["RS (5D)", "RS (10D)", "RS (20D)", "RS (50D)"] as const;
const PERIODIC_RS_HIDDEN_DEFAULT = new Set<string>(PERIODIC_RS_COLUMNS);
const RETURNS_HIDDEN_DEFAULT = new Set<string>(["Avg Deliv %", "3D+ Deliv %"]);
const RS_HEADER_TOOLTIPS: Record<string, string> = {
    "RS (5D)": "Relative Strength against Nifty 50 over 5 Trading Days",
    "RS (10D)": "Relative Strength against Nifty 50 over 10 Trading Days",
    "RS (20D)": "Relative Strength against Nifty 50 over 20 Trading Days",
    "RS (50D)": "Relative Strength against Nifty 50 over 50 Trading Days",
};

const RETURNS_COLUMN_OPTIONS: ColumnPickerOption[] = [
    ...returnColumns.map((col) => ({
        key: col,
        label: col,
        group: col.startsWith("RS") || col === "IBD RS Rating" ? "Relative Strength" : "Returns",
    })),
    { key: "Avg Deliv %", label: "Avg Deliv %", group: "Volume & Delivery" },
    { key: "3D+ Deliv %", label: "3D+ Deliv %", group: "Volume & Delivery" },
];

const BREADTH_COLUMN_OPTIONS: ColumnPickerOption[] = [
    { key: "Total", label: "Total", group: "Breadth" },
    { key: "> 200 SMA", label: "> 200 SMA", group: "Breadth" },
    { key: "> 50 SMA", label: "> 50 SMA", group: "Breadth" },
    ...GAINER_TIMEFRAMES.map((tf) => ({
        key: `${tf} Gainers`,
        label: `${tf} Gainers`,
        group: "Timeframe Gainers",
    })),
    { key: "Avg Deliv %", label: "Avg Deliv %", group: "Volume & Delivery" },
    { key: "3D+ Deliv %", label: "3D+ Deliv %", group: "Volume & Delivery" },
    ...PERIODIC_RS_COLUMNS.map((rsCol) => ({
        key: rsCol,
        label: rsCol,
        group: "Relative Strength",
    })),
    { key: "RS Rating", label: "RS Rating", group: "Relative Strength" },
];

const COMBINED_COLUMN_OPTIONS: ColumnPickerOption[] = [
    { key: "Total", label: "Total", group: "Breadth" },
    { key: "> 200 SMA", label: "> 200 SMA", group: "Breadth" },
    { key: "> 50 SMA", label: "> 50 SMA", group: "Breadth" },
    ...GAINER_TIMEFRAMES.map((tf) => {
        const label = TIMEFRAME_TO_METRIC_COL[tf];
        return {
            key: label,
            label,
            group: "Returns & Gainers",
        };
    }),
    { key: "Avg Deliv %", label: "Avg Deliv %", group: "Volume & Delivery" },
    { key: "3D+ Deliv %", label: "3D+ Deliv %", group: "Volume & Delivery" },
    ...PERIODIC_RS_COLUMNS.map((rsCol) => ({
        key: rsCol,
        label: rsCol,
        group: "Relative Strength",
    })),
    { key: "RS Rating", label: "RS Rating", group: "Relative Strength" },
];

function buildColumnVisibilityMap(
    options: ColumnPickerOption[],
    defaultVisible: boolean,
    hiddenByDefault?: Set<string>
): Record<string, boolean> {
    const map: Record<string, boolean> = {};
    options.forEach((opt) => {
        map[opt.key] = defaultVisible && !hiddenByDefault?.has(opt.key);
    });
    return map;
}

const DEFAULT_RETURNS_VISIBILITY = buildColumnVisibilityMap(RETURNS_COLUMN_OPTIONS, true, RETURNS_HIDDEN_DEFAULT);
const DEFAULT_BREADTH_VISIBILITY = buildColumnVisibilityMap(BREADTH_COLUMN_OPTIONS, true, PERIODIC_RS_HIDDEN_DEFAULT);
const DEFAULT_COMBINED_VISIBILITY = buildColumnVisibilityMap(COMBINED_COLUMN_OPTIONS, true, PERIODIC_RS_HIDDEN_DEFAULT);

export { computeExpansionOdds, classifyRegimeTS };

export function formatDateLabel(dateStr?: string | null): string {
    if (!dateStr) return "Latest";
    try {
        const d = new Date(dateStr + "T00:00:00");
        return d.toLocaleDateString("en-IN", {
            day: "2-digit",
            month: "short",
            year: "numeric",
        });
    } catch {
        return dateStr;
    }
}

function unpackHistoricalSession(rows: (string | number | null)[][], showCagr: boolean = false): any[] {
    return rows.map((r) => {
        const theme = String(r[0]);
        const r1d = r[1] !== null ? Number(r[1]) : null;
        const r1w = r[2] !== null ? Number(r[2]) : null;
        const r1m = r[3] !== null ? Number(r[3]) : null;
        const r3m = r[4] !== null ? Number(r[4]) : null;
        const r6m = r[5] !== null ? Number(r[5]) : null;
        const rytd = r[6] !== null ? Number(r[6]) : null;
        const r1y = r[7] !== null ? Number(r[7]) : null;
        let r3y = r[8] !== null ? Number(r[8]) : null;
        let r5y = r[9] !== null ? Number(r[9]) : null;
        const rs5d = r[10] !== null ? Number(r[10]) : null;
        const rs10d = r[11] !== null ? Number(r[11]) : null;
        const rs20d = r[12] !== null ? Number(r[12]) : null;
        const rs50d = r[13] !== null ? Number(r[13]) : null;
        const rs = r[14] !== null ? Number(r[14]) : null;
        const tot = Number(r[15] ?? 0);
        const a200 = Number(r[16] ?? 0);
        const b200 = Number(r[17] ?? 0);
        const p200 = Number(r[18] ?? 0);
        const g1d = r[19] !== null ? Number(r[19]) : null;
        const g1w = r[20] !== null ? Number(r[20]) : null;
        const g1m = r[21] !== null ? Number(r[21]) : null;
        const g3m = r[22] !== null ? Number(r[22]) : null;
        const g6m = r[23] !== null ? Number(r[23]) : null;
        const gytd = r[24] !== null ? Number(r[24]) : null;
        const g1y = r[25] !== null ? Number(r[25]) : null;
        const velo = r[26] !== null ? Number(r[26]) : 0;
        const odds = r[27] !== null ? Number(r[27]) : 0;
        const regimeCode = String(r[28] || "neutral");
        const has50Sma = r.length >= 32;
        const a50 = has50Sma && r[29] !== null ? Number(r[29]) : undefined;
        const b50 = has50Sma && r[30] !== null ? Number(r[30]) : undefined;
        const p50 = has50Sma && r[31] !== null ? Number(r[31]) : null;
        const valid50 = a50 !== undefined && b50 !== undefined ? a50 + b50 : undefined;
        const regConfig = REGIME_CONFIGS[regimeCode] || REGIME_CONFIGS.neutral;

        if (showCagr) {
            if (typeof r3y === "number" && r3y !== null) {
                r3y = (Math.pow(1 + r3y / 100, 1 / 3) - 1) * 100;
            }
            if (typeof r5y === "number" && r5y !== null) {
                r5y = (Math.pow(1 + r5y / 100, 1 / 5) - 1) * 100;
            }
        }

        const timeframes: Record<string, any> = {
            "1D": { pct: g1d ?? 0, gained: Math.round(((g1d ?? 0) / 100) * tot), total: tot, declined: 0, flat: 0, unlisted: 0 },
            "1W": { pct: g1w ?? 0, gained: Math.round(((g1w ?? 0) / 100) * tot), total: tot, declined: 0, flat: 0, unlisted: 0 },
            "1M": { pct: g1m ?? 0, gained: Math.round(((g1m ?? 0) / 100) * tot), total: tot, declined: 0, flat: 0, unlisted: 0 },
            "3M": { pct: g3m ?? 0, gained: Math.round(((g3m ?? 0) / 100) * tot), total: tot, declined: 0, flat: 0, unlisted: 0 },
            "6M": { pct: g6m ?? 0, gained: Math.round(((g6m ?? 0) / 100) * tot), total: tot, declined: 0, flat: 0, unlisted: 0 },
            "YTD": { pct: gytd ?? 0, gained: Math.round(((gytd ?? 0) / 100) * tot), total: tot, declined: 0, flat: 0, unlisted: 0 },
            "1Y": { pct: g1y ?? 0, gained: Math.round(((g1y ?? 0) / 100) * tot), total: tot, declined: 0, flat: 0, unlisted: 0 },
        };

        const breadthObj: ThemeBreadthSummaryMetrics = {
            theme,
            totalStocks: tot,
            above200Sma: a200,
            below200Sma: b200,
            pctAbove200Sma: p200,
            above50Sma: a50,
            below50Sma: b50,
            valid50Sma: valid50,
            pctAbove50Sma: p50,
            timeframes,
        };

        const unifiedWave = getUnifiedWaveSignal({
            b1w: g1w ?? 0,
            b1d: g1d ?? 0,
            b200: p200,
            b1m: g1m ?? 0,
            regime: regimeCode,
        });

        return {
            "Theme/Index": theme,
            "1 Day": r1d,
            "1 Week": r1w,
            "1 Month": r1m,
            "3 Months": r3m,
            "6 Months": r6m,
            "YTD": rytd,
            "1 Year": r1y,
            "3 Years": r3y,
            "5 Years": r5y,
            "RS (5D)": rs5d,
            "RS (10D)": rs10d,
            "RS (20D)": rs20d,
            "RS (50D)": rs50d,
            "RS Rating": rs,
            "IBD RS Rating": rs,
            breadth: breadthObj,
            breadth_totalStocks: tot,
            breadth_above200Sma: a200,
            breadth_below200Sma: b200,
            breadth_pctAbove200Sma: p200,
            breadth_above50Sma: a50 ?? null,
            breadth_below50Sma: b50 ?? null,
            breadth_valid50Sma: valid50 ?? null,
            breadth_pctAbove50Sma: p50,
            breadth_1D_pct: g1d,
            breadth_1W_pct: g1w,
            breadth_1M_pct: g1m,
            breadth_3M_pct: g3m,
            breadth_6M_pct: g6m,
            breadth_YTD_pct: gytd,
            breadth_1Y_pct: g1y,
            breadth_velocity: velo,
            expansion_odds: odds,
            regime: regimeCode,
            forward_guidance: regConfig.guidance,
            unified_wave: unifiedWave,
            wave_code: unifiedWave.code,
            wave_badge: unifiedWave.badge,
        };
    });
}

export function PerformanceHeatmap({
    data,
    globalLatestDate,
    marketStatus,
    breadthMetrics,
    availableDates,
    waveContext,
    topLeadersMap,
}: PerformanceHeatmapProps) {
    const [viewMode, setViewMode] = useLocalStorage<HeatmapViewMode>("ph_viewMode", "returns");
    const [showCagr, setShowCagr] = useLocalStorage("ph_showCagr", false);
    const [searchQuery, setSearchQuery] = useState("");
    const [displayedCount, setDisplayedCount] = useState<number>(data.length);

    // Swing Trading Forecaster & Candidate Drawer State
    const [swingHorizon, setSwingHorizon] = useLocalStorage<SwingHorizon>("ph_swingHorizon", "5D");
    const [drawerSector, setDrawerSector] = useState<string | null>(null);
    const [drawerRowData, setDrawerRowData] = useState<any | null>(null);
    const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
    const [constituentPerfMap, setConstituentPerfMap] = useState<ConstituentPerformanceMap | null>(null);

    // Concept & Logic Guide Pop-out Drawer & Forecaster Toolbar Filter State
    const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
    const [activeGuideConcept, setActiveGuideConcept] = useState<string | null>(null);
    const [forecasterFilterTab, setForecasterFilterTab] = useState<"all" | "waves_dips" | "bull_trends">("all");

    // Prefetch constituent performance when in forecaster mode for instant drawer opening
    useEffect(() => {
        let isMounted = true;
        if (viewMode === "forecaster" && !constituentPerfMap) {
            fetch("/data/constituent_performance/constituent_performance_latest.json")
                .then((res) => (res.ok ? res.json() : null))
                .then((data: ConstituentPerformanceMap | null) => {
                    if (isMounted && data) {
                        setConstituentPerfMap(data);
                    }
                })
                .catch((err) => {
                    console.warn("Could not prefetch constituent performance:", err);
                });
        }
        return () => {
            isMounted = false;
        };
    }, [viewMode, constituentPerfMap]);


    // Time-Travel / Historical Replay State
    const [selectedDate, setSelectedDate] = useState<string>("latest");
    const [historyData, setHistoryData] = useState<DailyBreadthHistory1Y | null>(null);
    const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(false);
    const [isDateDropdownOpen, setIsDateDropdownOpen] = useState<boolean>(false);
    const [dateSearchQuery, setDateSearchQuery] = useState<string>("");
    const dateDropdownRef = useRef<HTMLDivElement>(null);

    // Fetch rolling 1Y history on mount
    useEffect(() => {
        let isMounted = true;
        async function loadHistory() {
            if (historyData) return;
            setIsLoadingHistory(true);
            try {
                const res = await fetch("/data/history/daily_breadth_history_1y.json");
                if (res.ok) {
                    const json: DailyBreadthHistory1Y = await res.json();
                    if (isMounted) {
                        setHistoryData(json);
                    }
                }
            } catch (err) {
                console.warn("Could not load daily_breadth_history_1y.json", err);
            } finally {
                if (isMounted) setIsLoadingHistory(false);
            }
        }
        loadHistory();
        return () => { isMounted = false; };
    }, [historyData]);

    const selectableDates = useMemo(() => {
        if (historyData?.dates && historyData.dates.length > 0) {
            return historyData.dates;
        }
        if (availableDates && availableDates.length > 0) {
            return availableDates;
        }
        return globalLatestDate ? [globalLatestDate] : [];
    }, [historyData, availableDates, globalLatestDate]);

    const filteredDates = useMemo(() => {
        // Exclude newest session since it is already represented by 'Latest Session (Live)' at the top
        const pastDates = selectableDates.slice(1);
        if (!dateSearchQuery.trim()) return pastDates;
        const q = dateSearchQuery.toLowerCase();
        return pastDates.filter(d => {
            if (d.toLowerCase().includes(q)) return true;
            const formatted = formatDateLabel(d).toLowerCase();
            return formatted.includes(q);
        });
    }, [selectableDates, dateSearchQuery]);

    // Close date dropdown on outside click
    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (dateDropdownRef.current && !dateDropdownRef.current.contains(event.target as Node)) {
                setIsDateDropdownOpen(false);
            }
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    const [showSelectedOnly, setShowSelectedOnly] = useLocalStorage("ph_showSelectedOnly", false);
    
    // Set is not serializable for localStorage directly, so we store string[] and convert
    const [selectedThemesArr, setSelectedThemesArr] = useLocalStorage<string[]>("ph_selectedThemes", []);
    const selectedThemes = useMemo(() => new Set(selectedThemesArr), [selectedThemesArr]);
    
    // Category filters
    const [showBroadMarket, setShowBroadMarket] = useLocalStorage("ph_showBroadMarket", true);
    const [showSectors, setShowSectors] = useLocalStorage("ph_showSectors", true);
    const [showIndustries, setShowIndustries] = useLocalStorage("ph_showIndustries", true);
    
    const gridRef = useRef<AgGridReact>(null);
    const tableRef = useRef<HTMLDivElement>(null);

    const [visibleColumns, setVisibleColumns] = useLocalStorage<Record<string, boolean>>(
        "ph_visibleColumns",
        () => DEFAULT_RETURNS_VISIBILITY
    );
    const [visibleBreadthColumns, setVisibleBreadthColumns] = useLocalStorage<Record<string, boolean>>(
        "ph_visibleBreadthColumns",
        () => DEFAULT_BREADTH_VISIBILITY
    );
    const [visibleCombinedColumns, setVisibleCombinedColumns] = useLocalStorage<Record<string, boolean>>(
        "ph_visibleCombinedColumns",
        () => DEFAULT_COMBINED_VISIBILITY
    );

    const mergedReturnsColumns = useMemo(
        () => ({ ...DEFAULT_RETURNS_VISIBILITY, ...visibleColumns }),
        [visibleColumns]
    );
    const mergedBreadthColumns = useMemo(
        () => ({ ...DEFAULT_BREADTH_VISIBILITY, ...visibleBreadthColumns }),
        [visibleBreadthColumns]
    );
    const mergedCombinedColumns = useMemo(
        () => ({ ...DEFAULT_COMBINED_VISIBILITY, ...visibleCombinedColumns }),
        [visibleCombinedColumns]
    );

    const onSelectionChanged = useCallback((event: SelectionChangedEvent) => {
        const selectedNodes = event.api.getSelectedNodes();
        const selectedIds = selectedNodes.map(node => node.data["Theme/Index"]);
        setSelectedThemesArr(selectedIds);
    }, [setSelectedThemesArr]);

    const getThemeTickers = useCallback((themes: string[]): string[] => {
        if (!marketStatus) return [];
        const allTickers = new Set<string>();

        themes.forEach(title => {
            let statusKey = "";
            const resolvedTitle = resolveDataKey(title);

            for (const key of Object.keys(marketStatus)) {
                if (key.toLowerCase() === resolvedTitle) {
                    statusKey = key;
                    break;
                }
            }

            if (!statusKey) {
                const upperKey = title.toUpperCase();
                if (marketStatus[upperKey]) statusKey = upperKey;
                else if (title.startsWith("Nifty ")) {
                    const niftyUpper = "NIFTY " + title.slice(6).toUpperCase();
                    if (marketStatus[niftyUpper]) statusKey = niftyUpper;
                }
            }

            if (statusKey && marketStatus[statusKey]) {
                const s = marketStatus[statusKey];
                [...(s.above || []), ...(s.below || []), ...(s.new_stock || [])].forEach(t => allTickers.add(t));
            }
        });

        return Array.from(allTickers);
    }, [marketStatus]);

    const getActiveTickers = useCallback((): string[] => {
        if (selectedThemes.size > 0) {
            return getThemeTickers(Array.from(selectedThemes));
        }

        const api = gridRef.current?.api;
        const visibleThemes: string[] = [];
        if (api) {
            api.forEachNodeAfterFilterAndSort((node) => {
                if (node.data?.["Theme/Index"]) {
                    visibleThemes.push(node.data["Theme/Index"]);
                }
            });
        }
        const themes = visibleThemes.length > 0 ? visibleThemes : data.map(r => r["Theme/Index"]);
        return getThemeTickers(themes);
    }, [selectedThemes, getThemeTickers, data]);

    const handleOpenTabs = useCallback(() => {
        const tickersToOpen = getActiveTickers();
        if (tickersToOpen.length === 0) return;

        // Limit opening tabs to 25 to prevent browser hanging
        if (tickersToOpen.length > 25) {
            alert(`Opening ${tickersToOpen.length} tabs might slow down your browser. Please use the "Copy Watchlist" button instead and paste it directly into TradingView.`);
            return;
        }

        tickersToOpen.forEach((ticker, index) => {
            setTimeout(() => {
                const url = makeTradingViewUrl(ticker);
                window.open(url, "_blank");
            }, index * 150);
        });
    }, [getActiveTickers]);

    // Augment data with precomputed breadth metrics and CAGR transforms
    const displayData = useMemo(() => {
        return data.map((row) => {
            const title = row["Theme/Index"];
            const breadth = breadthMetrics ? lookupThemeBreadth(title, breadthMetrics) : null;
            return augmentThemeRow(row, breadth, waveContext?.[title], showCagr);
        });
    }, [data, showCagr, breadthMetrics, waveContext]);

    const activeData = useMemo(() => {
        if (selectedDate !== "latest" && historyData?.sessions?.[selectedDate]) {
            return unpackHistoricalSession(historyData.sessions[selectedDate], showCagr);
        }
        return displayData;
    }, [selectedDate, historyData, displayData, showCagr]);

    // Synchronize AgGrid sort state on viewMode switch
    useEffect(() => {
        const api = gridRef.current?.api;
        if (!api) return;
        const storedState = window.localStorage.getItem(`agGridState_heatmap_${viewMode}`);
        if (storedState) {
            try {
                const parsed = JSON.parse(storedState);
                if (Array.isArray(parsed)) {
                    const sortState = parsed
                        .filter((s: any) => s.sort != null)
                        .map((s: any) => ({ colId: s.colId, sort: s.sort, sortIndex: s.sortIndex }));
                    if (sortState.length > 0) {
                        api.applyColumnState({ state: sortState, applyOrder: false });
                        return;
                    }
                }
            } catch (e) {
                console.warn("Failed to apply AG grid sort state", e);
            }
        }
        if (viewMode === "forecaster") {
            api.applyColumnState({
                state: [{ colId: "edge_and_odds", sort: "desc" }],
                defaultState: { sort: null },
            });
        }
    }, [viewMode]);

    useEffect(() => {
        setDisplayedCount(activeData.length);
    }, [activeData.length]);

    const numberFilterParams = {
        filterOptions: [
            "greaterThan",
            "greaterThanOrEqual",
            "lessThan",
            "lessThanOrEqual",
            "inRange",
            "equals",
            "notEqual",
            "blank",
            "notBlank",
        ],
        defaultOption: "greaterThan",
        maxNumConditions: 2,
        buttons: ["apply", "reset"],
        closeOnApply: true,
    };

    const textFilterParams = {
        filterOptions: ["contains", "startsWith", "endsWith", "equals", "notEqual"],
        defaultOption: "contains",
        buttons: ["apply", "reset"],
        closeOnApply: true,
        textFormatter: (from: string) => {
            if (!from) return "";
            return stripLeadingEmoji(from).toLowerCase().trim();
        },
    };

    const themeRenderer = useCallback((params: { value: string }) => {
        if (!params.value) return null;
        const config = ALL_CONFIGS.find((c) => c.title === params.value);
        if (!config) return <span className="text-white font-medium">{params.value}</span>;

        let path = "";
        if (config.category === "broad-market") path = `/broad-market/${config.id}`;
        else if (config.category === "sectors") path = `/sectors/${config.id}`;
        else if (config.category === "industries") path = `/industries/${config.id}`;

        return (
            <a
                href={path}
                onClick={(e) => e.stopPropagation()}
                className="text-blue-400 hover:text-blue-300 font-medium transition-colors"
            >
                {params.value}
            </a>
        );
    }, []);

    const rsRatingCol: ColDef = useMemo(() => ({
        headerName: "RS Rating",
        field: "RS Rating",
        valueGetter: (params) => params.data?.["RS Rating"] ?? params.data?.["IBD RS Rating"] ?? null,
        width: 140,
        minWidth: 130,
        cellRenderer: (params: { value: number | null }) => {
            if (params.value === null || params.value === undefined) return <span className="text-gray-500 font-mono">—</span>;
            const rating = Number(params.value);
            let bg = "bg-slate-800/80 text-slate-300 border-slate-700";
            if (rating >= 90) bg = "bg-emerald-950/80 text-emerald-300 border-emerald-700/80";
            else if (rating >= 80) bg = "bg-cyan-950/80 text-cyan-300 border-cyan-700/80";
            else if (rating < 50) bg = "bg-red-950/40 text-red-400 border-red-900/50";
            return (
                <span className={`px-2 py-0.5 rounded text-xs font-bold font-mono border ${bg}`}>
                    RS {rating}
                </span>
            );
        },
        sortable: true,
        filter: "agNumberColumnFilter",
        filterParams: numberFilterParams,
        filterValueGetter: (params) => {
            const val = params.data?.["RS Rating"] ?? params.data?.["IBD RS Rating"];
            if (val === null || val === undefined || val === "") return null;
            const num = Number(val);
            return isNaN(num) ? null : num;
        },
        headerTooltip: "Relative Strength Rating (1-99) weighted across 4 quarters (40% Q1, 20% Q2, 20% Q3, 20% Q4) vs all sectors & themes"
    }), []);

    const columnDefs = useMemo<ColDef[]>(() => {
        const baseCols: ColDef[] = [
            {
                headerName: "",
                field: "checkbox",
                headerCheckboxSelection: true,
                checkboxSelection: true,
                pinned: "left",
                width: 48,
                maxWidth: 48,
                suppressHeaderMenuButton: true,
                suppressHeaderFilterButton: true,
                resizable: false,
                sortable: false,
                filter: false,
                flex: 0,
            },
            {
                headerName: "Theme / Index",
                field: "Theme/Index",
                pinned: "left",
                width: 200,
                minWidth: 160,
                filter: "agTextColumnFilter",
                filterParams: textFilterParams,
                filterValueGetter: (params) => params.data?.["Theme/Index"] ?? "",
                cellRenderer: themeRenderer,
            },
        ];

        const makeMetricOrRsCol = (col: string, hide: boolean): ColDef => {
            const width = col.startsWith("RS") ? 132 : col.includes("CAGR") ? 150 : 124;
            const minWidth = col.startsWith("RS") ? 118 : 110;
            return {
                headerName: col,
                field: col,
                hide,
                width,
                minWidth,
                valueFormatter: returnFormatter,
                cellStyle: getHeatmapStyle,
                sortable: true,
                filter: "agNumberColumnFilter",
                filterParams: numberFilterParams,
                filterValueGetter: (params) => {
                    const val = params.data?.[col];
                    if (val === null || val === undefined || val === "") return null;
                    const num = Number(val);
                    return isNaN(num) ? null : num;
                },
                headerTooltip: RS_HEADER_TOOLTIPS[col],
            };
        };

        const makeAvgDelivCol = (hide: boolean): ColDef => ({
            headerName: "Avg Deliv %",
            field: "breadth_avgDelivPct",
            hide,
            width: 142,
            minWidth: 128,
            sortable: true,
            suppressHeaderMenuButton: true,
            filter: "agNumberColumnFilter",
            filterParams: numberFilterParams,
            filterValueGetter: (params) => {
                const val = params.data?.breadth_avgDelivPct ?? params.data?.breadth?.avgDelivPct;
                if (val === null || val === undefined || val === "") return null;
                const num = Number(val);
                return isNaN(num) ? null : num;
            },
            headerTooltip: "Equal-weighted average Daily Delivery % across active constituents in this theme",
            cellRenderer: (params: any) => {
                const b: ThemeBreadthSummaryMetrics | null = params.data?.breadth;
                const pct = params.data?.breadth_avgDelivPct ?? b?.avgDelivPct;
                if (pct === null || pct === undefined || isNaN(Number(pct))) {
                    return <span className="text-gray-500">—</span>;
                }
                const v = Number(pct);
                const valid = b?.validDelivCount ?? 0;
                const total = b?.totalStocks ?? 0;
                const color =
                    v >= 55 ? "text-emerald-400" :
                    v >= 45 ? "text-cyan-300" :
                    "text-slate-300";
                const tooltip = `${params.data["Theme/Index"]}\nAvg Delivery %: ${v.toFixed(1)}%${total > 0 ? `\nCoverage: ${valid} / ${total} stocks` : ""}`;
                return (
                    <div className="flex flex-col items-center justify-center h-full py-0.5 leading-none text-center antialiased" title={tooltip}>
                        <span className={`text-[13px] font-medium font-mono tracking-tight ${color}`}>
                            {v.toFixed(1)}%
                        </span>
                        {total > 0 && (
                            <span className="text-[11px] text-slate-400 font-normal mt-1">
                                {valid}/{total}
                            </span>
                        )}
                    </div>
                );
            },
        });

        const makeDelivStreak3dCol = (hide: boolean): ColDef => ({
            headerName: "3D+ Deliv %",
            field: "breadth_pctDelivStreak3d",
            hide,
            width: 145,
            minWidth: 130,
            sortable: true,
            suppressHeaderMenuButton: true,
            filter: "agNumberColumnFilter",
            filterParams: numberFilterParams,
            filterValueGetter: (params) => {
                const val = params.data?.breadth_pctDelivStreak3d ?? params.data?.breadth?.pctDelivStreak3d;
                if (val === null || val === undefined || val === "") return null;
                const num = Number(val);
                return isNaN(num) ? null : num;
            },
            headerTooltip: "% of active non-T2T constituents with a ≥ 3D consecutive Delivery % ≥ 60% streak",
            cellRenderer: (params: any) => {
                const b: ThemeBreadthSummaryMetrics | null = params.data?.breadth;
                const pct = params.data?.breadth_pctDelivStreak3d ?? b?.pctDelivStreak3d;
                if (pct === null || pct === undefined || isNaN(Number(pct))) {
                    return <span className="text-gray-500">—</span>;
                }
                const v = Number(pct);
                const cnt = b?.delivStreak3dCount ?? 0;
                const volCnt = b?.delivStreak3dVolCount ?? 0;
                const valid = b?.validDelivCount ?? 0;
                const color =
                    v >= 20 ? "text-emerald-400" :
                    v >= 10 ? "text-cyan-300" :
                    v > 0 ? "text-slate-200" :
                    "text-slate-500";
                const tooltip = `${params.data["Theme/Index"]}\n3D+ Delivery Streak (≥60%): ${v.toFixed(1)}% (${cnt}/${valid} stocks)${volCnt > 0 ? `\nVolume Confirmed (≥1.2×): ${volCnt}` : ""}`;
                return (
                    <div className="flex flex-col items-center justify-center h-full py-0.5 leading-none text-center antialiased" title={tooltip}>
                        <span className={`text-[13px] font-medium font-mono tracking-tight ${color}`}>
                            {v.toFixed(1)}%
                        </span>
                        {valid > 0 && (
                            <span className="text-[11px] text-slate-400 font-normal mt-1">
                                {cnt}/{valid}
                                {volCnt > 0 ? ` · ${volCnt}🔥` : ""}
                            </span>
                        )}
                    </div>
                );
            },
        });

        // 1. RETURNS MODE (Original Heatmap)
        if (viewMode === "returns") {
            const cols = [...baseCols];
            for (const col of returnColumns) {
                if (col === "RS Rating" || col === "IBD RS Rating") {
                    cols.push({
                        ...rsRatingCol,
                        hide: !mergedReturnsColumns[col],
                    });
                } else {
                    cols.push(makeMetricOrRsCol(col, !mergedReturnsColumns[col]));
                }
            }
            cols.push(makeAvgDelivCol(!mergedReturnsColumns["Avg Deliv %"]));
            cols.push(makeDelivStreak3dCol(!mergedReturnsColumns["3D+ Deliv %"]));
            return cols;
        }

        const makeTotalStocksCol = (hide: boolean): ColDef => ({
            headerName: "Total",
            field: "breadth_totalStocks",
            hide,
            width: 96,
            minWidth: 88,
            sortable: true,
            suppressHeaderMenuButton: true,
            filter: "agNumberColumnFilter",
            filterParams: numberFilterParams,
            filterValueGetter: (params) => {
                const val = params.data?.breadth_totalStocks ?? params.data?.breadth?.totalStocks;
                if (val === null || val === undefined || val === "") return null;
                const num = Number(val);
                return isNaN(num) ? null : num;
            },
            headerTooltip: "Total number of constituent stocks tracked in this theme",
            cellRenderer: (params: { value: number | null }) => {
                if (params.value === null || params.value === undefined) return <span className="text-gray-500">—</span>;
                return (
                    <div className="flex items-center justify-center h-full">
                        <span className="px-2 py-0.5 rounded bg-slate-800/80 border border-slate-700/60 text-xs text-slate-200 font-medium antialiased">
                            {params.value}
                        </span>
                    </div>
                );
            },
        });

        const makeSmaBreadthCol = ({
            headerName,
            field,
            smaType,
            hide,
        }: {
            headerName: string;
            field: string;
            smaType: 200 | 50;
            hide: boolean;
        }): ColDef => ({
            headerName,
            field,
            hide,
            width: 136,
            minWidth: 122,
            sortable: true,
            suppressHeaderMenuButton: true,
            cellStyle: getBreadthHeatmapStyle,
            filter: "agNumberColumnFilter",
            filterParams: numberFilterParams,
            filterValueGetter: (params) => {
                const breadthVal = smaType === 200
                    ? params.data?.breadth?.pctAbove200Sma
                    : params.data?.breadth?.pctAbove50Sma;
                const val = params.data?.[field] ?? breadthVal;
                if (val === null || val === undefined || val === "") return null;
                const num = Number(val);
                return isNaN(num) ? null : num;
            },
            headerTooltip: smaType === 200
                ? "% and count of constituents trading above their 200-day Simple Moving Average"
                : "% and count of constituents trading above their 50-day Simple Moving Average",
            cellRenderer: (params: any) => {
                const b: ThemeBreadthSummaryMetrics | null = params.data?.breadth;
                if (!b) return <span className="text-gray-500">—</span>;

                if (smaType === 200) {
                    if (b.pctAbove200Sma === undefined) return <span className="text-gray-500">—</span>;
                    const tooltip = `${params.data["Theme/Index"]}\nAbove 200 SMA: ${b.above200Sma} / ${b.totalStocks} (${b.pctAbove200Sma.toFixed(1)}%)\nBelow 200 SMA: ${b.below200Sma} / ${b.totalStocks}`;
                    return (
                        <div className="flex flex-col items-center justify-center h-full py-0.5 leading-none text-center antialiased" title={tooltip}>
                            <span className="text-[13px] font-medium tracking-tight">{b.pctAbove200Sma.toFixed(1)}%</span>
                            <span className="text-[11px] text-slate-300/80 font-normal mt-1">
                                {b.above200Sma}/{b.totalStocks}
                            </span>
                        </div>
                    );
                }

                if (b.pctAbove50Sma === null || b.pctAbove50Sma === undefined) {
                    return <span className="text-gray-500">—</span>;
                }
                const above = b.above50Sma ?? 0;
                const validTotal = b.valid50Sma ?? b.totalStocks;
                const below = b.below50Sma ?? Math.max(0, validTotal - above);
                const unlisted50 = Math.max(0, b.totalStocks - validTotal);
                const tooltip = `${params.data["Theme/Index"]}\nAbove 50 SMA: ${above} / ${validTotal} (${b.pctAbove50Sma.toFixed(1)}%)\nBelow 50 SMA: ${below} / ${validTotal}${unlisted50 > 0 ? `\nNew IPOs (<50D): ${unlisted50} (Excluded from denominator)` : ""}`;
                return (
                    <div className="flex flex-col items-center justify-center h-full py-0.5 leading-none text-center antialiased" title={tooltip}>
                        <span className="text-[13px] font-medium tracking-tight">{b.pctAbove50Sma.toFixed(1)}%</span>
                        <span className="text-[11px] text-slate-300/80 font-normal mt-1">
                            {above}/{validTotal}
                        </span>
                    </div>
                );
            },
        });

        // 2. BREADTH & GAINERS MODE (Strictly 1D to 1Y)
        if (viewMode === "breadth") {
            const cols = [...baseCols];

            cols.push(makeTotalStocksCol(!mergedBreadthColumns["Total"]));
            cols.push(makeSmaBreadthCol({
                headerName: "> 200 SMA",
                field: "breadth_pctAbove200Sma",
                smaType: 200,
                hide: !mergedBreadthColumns["> 200 SMA"],
            }));
            cols.push(makeSmaBreadthCol({
                headerName: "> 50 SMA",
                field: "breadth_pctAbove50Sma",
                smaType: 50,
                hide: !mergedBreadthColumns["> 50 SMA"],
            }));

            // Timeframes: 1D, 1W, 1M, 3M, 6M, YTD, 1Y
            for (const tf of GAINER_TIMEFRAMES) {
                const colLabel = `${tf} Gainers`;
                cols.push({
                    headerName: colLabel,
                    field: `breadth_${tf}_pct`,
                    hide: !mergedBreadthColumns[colLabel],
                    width: 140,
                    minWidth: 124,
                    sortable: true,
                    suppressHeaderMenuButton: true,
                    cellStyle: getBreadthHeatmapStyle,
                    filter: "agNumberColumnFilter",
                    filterParams: numberFilterParams,
                    filterValueGetter: (params) => {
                        const val = params.data?.[`breadth_${tf}_pct`] ?? params.data?.breadth?.timeframes?.[tf]?.pct;
                        if (val === null || val === undefined || val === "") return null;
                        const num = Number(val);
                        return isNaN(num) ? null : num;
                    },
                    headerTooltip: `% and count of constituents with positive returns (>0%) over ${tf} (unseasoned IPOs excluded from denominator)`,
                    cellRenderer: (params: any) => {
                        const stat = params.data?.breadth?.timeframes?.[tf];
                        if (!stat || stat.total === 0) return <span className="text-gray-500">—</span>;
                        const themeName = params.data["Theme/Index"];
                        const tooltip = `${themeName} — ${tf} Breadth\n────────────────────────\nActive Constituents: ${stat.total}\nGainers (>0%): ${stat.gained} / ${stat.total} (${stat.pct.toFixed(1)}%)\nDecliners (<0%): ${stat.declined} / ${stat.total}\nFlat (0%): ${stat.flat}${stat.unlisted > 0 ? `\nRecent IPOs (<${tf}): ${stat.unlisted} (Excluded from denominator)` : ""}`;
                        return (
                            <div className="flex flex-col items-center justify-center h-full py-0.5 leading-none text-center antialiased" title={tooltip}>
                                <span className="text-[13px] font-medium tracking-tight">{stat.pct.toFixed(1)}%</span>
                                <span className="text-[11px] text-slate-300/80 font-normal mt-1">
                                    {stat.gained}/{stat.total}
                                </span>
                            </div>
                        );
                    },
                });
            }

            // Volume & Delivery + Periodic RS & RS Rating
            cols.push(makeAvgDelivCol(!mergedBreadthColumns["Avg Deliv %"]));
            cols.push(makeDelivStreak3dCol(!mergedBreadthColumns["3D+ Deliv %"]));
            for (const rsCol of PERIODIC_RS_COLUMNS) {
                cols.push(makeMetricOrRsCol(rsCol, !mergedBreadthColumns[rsCol]));
            }
            cols.push({
                ...rsRatingCol,
                hide: !mergedBreadthColumns["RS Rating"],
            });
            return cols;
        }

        // 3. COMBINED MODE (Returns % + Gainers badge underneath)
        if (viewMode === "combined") {
            const cols = [...baseCols];

            cols.push(makeTotalStocksCol(!mergedCombinedColumns["Total"]));
            cols.push(makeSmaBreadthCol({
                headerName: "> 200 SMA",
                field: "breadth_pctAbove200Sma",
                smaType: 200,
                hide: !mergedCombinedColumns["> 200 SMA"],
            }));
            cols.push(makeSmaBreadthCol({
                headerName: "> 50 SMA",
                field: "breadth_pctAbove50Sma",
                smaType: 50,
                hide: !mergedCombinedColumns["> 50 SMA"],
            }));

            // Combined Timeframes: 1D to 1Y
            for (const tf of GAINER_TIMEFRAMES) {
                const metricCol = TIMEFRAME_TO_METRIC_COL[tf];
                cols.push({
                    headerName: metricCol,
                    field: metricCol,
                    hide: !mergedCombinedColumns[metricCol],
                    width: 126,
                    minWidth: 112,
                    sortable: true,
                    suppressHeaderMenuButton: true,
                    cellStyle: getHeatmapStyle,
                    filter: "agNumberColumnFilter",
                    filterParams: numberFilterParams,
                    filterValueGetter: (params) => {
                        const val = params.data?.[metricCol];
                        if (val === null || val === undefined || val === "") return null;
                        const num = Number(val);
                        return isNaN(num) ? null : num;
                    },
                    headerTooltip: `${metricCol} Equal-Weighted return and constituent gainers ratio`,
                    cellRenderer: (params: any) => {
                        const ret = params.value != null && params.value !== "" ? Number(params.value) : null;
                        const stat = params.data?.breadth?.timeframes?.[tf];
                        if (ret === null) return <span className="text-gray-500">—</span>;
                        const formattedRet = formatMetricReturn(ret);
                        const tooltip = stat 
                            ? `${params.data["Theme/Index"]} — ${tf}\nReturn: ${formattedRet}\nGainers: ${stat.gained}/${stat.total} (${stat.pct.toFixed(1)}%)\nDecliners: ${stat.declined}${stat.unlisted > 0 ? `\nRecent IPOs: ${stat.unlisted}` : ""}` 
                            : `Return: ${formattedRet}`;
                        return (
                            <div className="flex flex-col items-center justify-center h-full py-0.5 leading-none text-center antialiased" title={tooltip}>
                                <span className="text-[13px] font-medium tracking-tight">{formattedRet}</span>
                                {stat && stat.total > 0 && (
                                    <span className="text-[11px] text-slate-300/80 font-normal mt-1">
                                        {stat.gained}/{stat.total}
                                    </span>
                                )}
                            </div>
                        );
                    },
                });
            }

            // Volume & Delivery + Periodic RS & RS Rating
            cols.push(makeAvgDelivCol(!mergedCombinedColumns["Avg Deliv %"]));
            cols.push(makeDelivStreak3dCol(!mergedCombinedColumns["3D+ Deliv %"]));
            for (const rsCol of PERIODIC_RS_COLUMNS) {
                cols.push(makeMetricOrRsCol(rsCol, !mergedCombinedColumns[rsCol]));
            }
            cols.push({
                ...rsRatingCol,
                hide: !mergedCombinedColumns["RS Rating"],
            });
            return cols;
        }

        // 4. FORECASTER MODE (First-Principles Clean Decision Surface: 5 Core Decision Columns)
        if (viewMode === "forecaster") {
            const cols: ColDef[] = [
                baseCols[0], // Pinned Checkbox selection for Watchlist / TradingView batch export
                // 1. Theme / Sector Column
                {
                    headerName: "Theme / Sector",
                    field: "Theme/Index",
                    pinned: "left",
                    width: 240,
                    minWidth: 200,
                    sortable: true,
                    filter: "agTextColumnFilter",
                    filterParams: textFilterParams,
                    filterValueGetter: (params) => params.data?.["Theme/Index"] ?? "",
                    cellRenderer: (params: any) => {
                        const title = params.value;
                        if (!title) return null;
                        const total = params.data?.breadth_totalStocks ?? params.data?.breadth?.totalStocks;
                        const config = ALL_CONFIGS.find((c) => c.title === title);
                        let path = "";
                        if (config) {
                            if (config.category === "broad-market") path = `/broad-market/${config.id}`;
                            else if (config.category === "sectors") path = `/sectors/${config.id}`;
                            else if (config.category === "industries") path = `/industries/${config.id}`;
                        }
                        return (
                            <div className="flex items-center justify-between w-full pr-2">
                                {path ? (
                                    <a
                                        href={path}
                                        onClick={(e) => e.stopPropagation()}
                                        className="text-blue-400 hover:text-blue-300 font-semibold text-xs truncate transition-colors"
                                        title={title}
                                    >
                                        {title}
                                    </a>
                                ) : (
                                    <span className="text-slate-200 font-semibold text-xs truncate">{title}</span>
                                )}
                                {typeof total === "number" && total > 0 && (
                                    <span
                                        className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800/80 border border-slate-700/60 text-slate-400 flex-shrink-0 ml-1.5"
                                        title={`${total} constituent stocks tracked`}
                                    >
                                        • {total}
                                    </span>
                                )}
                            </div>
                        );
                    },
                },

                // 2. Unified Wave Signal (T+1) Column
                {
                    headerName: "Unified Wave Signal (T+1)",
                    colId: "unified_wave_signal",
                    width: 250,
                    minWidth: 220,
                    sortable: true,
                    filter: "agTextColumnFilter",
                    filterParams: textFilterParams,
                    valueGetter: (params) => {
                        const wave = params.data?.unified_wave;
                        if (wave) return getUnifiedWaveLabel(wave);
                        const w1 = Number(params.data?.breadth_1W_pct ?? 0);
                        const d1 = Number(params.data?.breadth_1D_pct ?? 0);
                        const p200 = Number(params.data?.breadth_pctAbove200Sma ?? 0);
                        const m1 = Number(params.data?.breadth_1M_pct ?? 0);
                        return getUnifiedWaveLabel(
                            getUnifiedWaveSignal({ b1w: w1, b1d: d1, b200: p200, b1m: m1, regime: params.data?.regime })
                        );
                    },
                    filterValueGetter: (params) => {
                        const wave = params.data?.unified_wave;
                        if (wave) return getUnifiedWaveLabel(wave);
                        const w1 = Number(params.data?.breadth_1W_pct ?? 0);
                        const d1 = Number(params.data?.breadth_1D_pct ?? 0);
                        const p200 = Number(params.data?.breadth_pctAbove200Sma ?? 0);
                        const m1 = Number(params.data?.breadth_1M_pct ?? 0);
                        return getUnifiedWaveLabel(
                            getUnifiedWaveSignal({ b1w: w1, b1d: d1, b200: p200, b1m: m1, regime: params.data?.regime })
                        );
                    },
                    headerTooltip:
                        "Definitive synthesized signal combining RRG trajectory, Breadth expansion, 52W Highs, and Swing Timing for Day T+1. Click badge or (i) to open Concept Guide.",
                    cellRenderer: (params: any) => {
                        const wave: UnifiedWaveConcept =
                            params.data?.unified_wave ||
                            getUnifiedWaveSignal({
                                b1w: Number(params.data?.breadth_1W_pct ?? 0),
                                b1d: Number(params.data?.breadth_1D_pct ?? 0),
                                b200: Number(params.data?.breadth_pctAbove200Sma ?? 0),
                                b1m: Number(params.data?.breadth_1M_pct ?? 0),
                                regime: params.data?.regime,
                            });
                        return (
                            <div className="flex items-center gap-1.5 h-full">
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveGuideConcept(wave.code);
                                        setIsGuideOpen(true);
                                    }}
                                    className={`px-2.5 py-1 rounded-md text-xs font-semibold border flex items-center gap-1.5 transition-all hover:scale-[1.02] cursor-pointer ${wave.bgClass} ${wave.textClass} ${wave.borderClass}`}
                                    title={`${wave.name}: ${wave.shortAction} (Click to open Concept Guide)`}
                                >
                                    <span>{wave.badge}</span>
                                    <Info size={11} className="opacity-70 hover:opacity-100 transition-opacity" />
                                </button>
                            </div>
                        );
                    },
                },

                // 3. Top Swing Leaders (Next Day) Column
                {
                    headerName: "Top Swing Leaders (Next Day)",
                    colId: "top_swing_leaders",
                    width: 270,
                    minWidth: 230,
                    sortable: false,
                    filter: false,
                    suppressHeaderMenuButton: true,
                    suppressHeaderFilterButton: true,
                    headerTooltip:
                        "Top 2 constituent swing candidate stocks with gold stars for 52W High breakouts. Click chip to open TradingView chart in new tab.",
                    cellRenderer: (params: any) => {
                        const theme = params.data?.["Theme/Index"];
                        const wave = params.data?.unified_wave;
                        const p200 = params.data?.breadth_pctAbove200Sma;
                        if (wave?.code === "avoid_bear_trap" || (p200 != null && p200 < 35)) {
                            return (
                                <div className="flex items-center h-full text-slate-500 text-xs italic">
                                    <span>— (Structural Downtrend)</span>
                                </div>
                            );
                        }

                        let leaders: ConstituentLeader[] | undefined = topLeadersMap?.[theme];
                        if ((!leaders || leaders.length === 0) && constituentPerfMap && marketStatus) {
                            const entry = resolveMarketStatusEntry(marketStatus, theme);
                            const tickers = entry
                                ? [...(entry.above || []), ...(entry.below || []), ...(entry.new_stock || [])]
                                : [];
                            leaders = getTopConstituentLeaders(tickers, constituentPerfMap, 2);
                        }

                        if (!leaders || leaders.length === 0) {
                            return (
                                <div className="flex items-center h-full text-slate-600 text-xs font-mono">
                                    <span>—</span>
                                </div>
                            );
                        }

                        return (
                            <div className="flex items-center gap-1.5 h-full">
                                {leaders.map((leader: ConstituentLeader) => {
                                    const tvUrl = makeTradingViewUrl(leader.ticker);
                                    return (
                                        <a
                                            key={leader.ticker}
                                            href={tvUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            onClick={(e) => e.stopPropagation()}
                                            className="px-2 py-0.5 rounded bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 hover:border-blue-500/60 text-slate-200 hover:text-blue-300 text-xs font-semibold flex items-center gap-1 transition-all shadow-sm group cursor-pointer"
                                            title={`${leader.label} (RS: ${leader.rsRating}${
                                                leader.is52wHigh ? " • 52W High Breakout" : ""
                                            }) — Click to open TradingView chart`}
                                        >
                                            {leader.is52wHigh && (
                                                <span className="text-amber-400 font-bold" title="52-Week High Breakout">
                                                    ⭐
                                                </span>
                                            )}
                                            <span className="font-mono text-[11px] tracking-tight">{leader.label}</span>
                                            {leader.rsRating > 0 && (
                                                <span className="text-[10px] font-mono text-slate-400 bg-slate-800/80 px-1 rounded ml-0.5">
                                                    {leader.rsRating}
                                                </span>
                                            )}
                                        </a>
                                    );
                                })}
                            </div>
                        );
                    },
                },

                // 4. Edge & Odds Column
                {
                    headerName: "Edge & Odds",
                    colId: "edge_and_odds",
                    width: 152,
                    minWidth: 136,
                    sortable: true,
                    filter: "agNumberColumnFilter",
                    filterParams: numberFilterParams,
                    valueGetter: (params) => {
                        const reg = params.data?.regime || "neutral";
                        const stats = getEmpiricalStats(reg, swingHorizon);
                        const wave = params.data?.unified_wave;
                        if (wave?.edgePct) return wave.edgePct;
                        return Math.round(stats.winRate);
                    },
                    filterValueGetter: (params) => {
                        const reg = params.data?.regime || "neutral";
                        const stats = getEmpiricalStats(reg, swingHorizon);
                        const wave = params.data?.unified_wave;
                        if (wave?.edgePct) return wave.edgePct;
                        return Math.round(stats.winRate);
                    },
                    headerTooltip: `Empirical 12-Year Edge & Statistical Odds for ${swingHorizon} swing horizon`,
                    cellRenderer: (params: any) => {
                        const reg = params.data?.regime || "neutral";
                        const stats = getEmpiricalStats(reg, swingHorizon);
                        const wave = params.data?.unified_wave;
                        const edgePct = wave?.edgePct ?? Math.round(stats.winRate);
                        const edgeLabel = wave?.edgeLabel ?? `${edgePct}% Edge`;

                        let pillColor = "bg-slate-900 border-slate-700 text-slate-300";
                        if (edgePct >= 70) {
                            pillColor =
                                "bg-emerald-950/80 border-emerald-600/80 text-emerald-300 font-bold shadow-sm shadow-emerald-500/20";
                        } else if (edgePct >= 60) {
                            pillColor = "bg-cyan-950/80 border-cyan-600/80 text-cyan-300 font-semibold";
                        } else if (edgePct < 50) {
                            pillColor = "bg-red-950/60 border-red-800/70 text-red-400 font-semibold";
                        }

                        const tooltip =
                            wave?.empiricalEdge && swingHorizon === "5D"
                                ? `12-Yr Win Rate: ${wave.empiricalEdge.winRate} | Profit Factor: ${wave.empiricalEdge.profitFactor.toFixed(
                                      2
                                  )} | Drawdown Noise: ${wave.empiricalEdge.medMae}${
                                      wave.empiricalEdge.sampleSize
                                          ? ` | Sample: ${wave.empiricalEdge.sampleSize.toLocaleString()}`
                                          : ""
                                  }`
                                : `12-Yr Win Rate: ${stats.winRate.toFixed(1)}% | Profit Factor: ${stats.profitFactor.toFixed(
                                      2
                                  )} | Exp Return: ${stats.medReturn > 0 ? "+" : ""}${stats.medReturn.toFixed(
                                      2
                                  )}% | Sample: ${stats.sampleSize.toLocaleString()}`;

                        return (
                            <div className="flex items-center justify-center h-full" title={tooltip}>
                                <span className={`px-2.5 py-0.5 rounded-full text-xs font-mono border ${pillColor}`}>
                                    {edgeLabel}
                                </span>
                            </div>
                        );
                    },
                },

                // 5. Suggested Stop Column
                {
                    headerName: "Suggested Stop",
                    colId: "suggested_stop",
                    width: 175,
                    minWidth: 160,
                    sortable: true,
                    filter: "agNumberColumnFilter",
                    filterParams: numberFilterParams,
                    valueGetter: (params) => {
                        const wave = params.data?.unified_wave;
                        const p200 = params.data?.breadth_pctAbove200Sma;
                        if (wave?.code === "avoid_bear_trap" || (p200 != null && p200 < 35)) {
                            return null;
                        }
                        const reg = params.data?.regime || "neutral";
                        return getEmpiricalStats(reg, swingHorizon).suggestedStop;
                    },
                    filterValueGetter: (params) => {
                        const wave = params.data?.unified_wave;
                        const p200 = params.data?.breadth_pctAbove200Sma;
                        if (wave?.code === "avoid_bear_trap" || (p200 != null && p200 < 35)) {
                            return null;
                        }
                        const reg = params.data?.regime || "neutral";
                        return getEmpiricalStats(reg, swingHorizon).suggestedStop;
                    },
                    headerTooltip: `Suggested Stop-Loss budget & Normal Drawdown Noise (MedMAE) for ${swingHorizon} swing horizon`,
                    cellRenderer: (params: any) => {
                        const reg = params.data?.regime || "neutral";
                        const stats = getEmpiricalStats(reg, swingHorizon);
                        const wave = params.data?.unified_wave;
                        const p200 = params.data?.breadth_pctAbove200Sma;
                        if (wave?.code === "avoid_bear_trap" || (p200 != null && p200 < 35)) {
                            return (
                                <div className="flex items-center justify-center h-full text-slate-500 font-mono text-xs">
                                    <span>—</span>
                                </div>
                            );
                        }

                        const stopText =
                            swingHorizon === "5D" && wave?.suggestedStop
                                ? wave.suggestedStop
                                : `${stats.suggestedStop.toFixed(1)}% (${stats.medMae.toFixed(1)}% noise)`;
                        const cleanStop = stopText.startsWith("Stop: ") ? stopText.slice(6) : stopText;

                        return (
                            <div
                                className="flex items-center justify-center h-full text-center"
                                title={`Normal Noise Drawdown: ${stats.medMae.toFixed(
                                    1
                                )}% | Suggested Stop: ${stats.suggestedStop.toFixed(1)}%`}
                            >
                                <span className="px-2.5 py-0.5 rounded bg-slate-900/90 border border-slate-800 text-[11px] font-mono text-slate-300">
                                    Stop: <strong className="text-amber-400 font-semibold">{cleanStop}</strong>
                                </span>
                            </div>
                        );
                    },
                },
            ];
            return cols;
        }

        return baseCols;
    }, [viewMode, mergedReturnsColumns, mergedBreadthColumns, mergedCombinedColumns, rsRatingCol, themeRenderer, swingHorizon, topLeadersMap, constituentPerfMap, marketStatus]);

    const defaultColDef = useMemo<ColDef>(
        () => ({
            resizable: true,
            suppressMovable: true,
            suppressHeaderMenuButton: true,
            filter: "agNumberColumnFilter",
            filterParams: numberFilterParams,
            minWidth: 90,
        }),
        []
    );

    const activeColumnPicker = useMemo(() => {
        if (viewMode === "returns") {
            return {
                options: RETURNS_COLUMN_OPTIONS,
                visibility: mergedReturnsColumns,
                defaults: DEFAULT_RETURNS_VISIBILITY,
                setVisibility: setVisibleColumns,
            };
        }
        if (viewMode === "breadth") {
            return {
                options: BREADTH_COLUMN_OPTIONS,
                visibility: mergedBreadthColumns,
                defaults: DEFAULT_BREADTH_VISIBILITY,
                setVisibility: setVisibleBreadthColumns,
            };
        }
        if (viewMode === "combined") {
            return {
                options: COMBINED_COLUMN_OPTIONS,
                visibility: mergedCombinedColumns,
                defaults: DEFAULT_COMBINED_VISIBILITY,
                setVisibility: setVisibleCombinedColumns,
            };
        }
        return null;
    }, [
        viewMode,
        mergedReturnsColumns,
        mergedBreadthColumns,
        mergedCombinedColumns,
        setVisibleColumns,
        setVisibleBreadthColumns,
        setVisibleCombinedColumns,
    ]);

    const isExternalFilterPresent = useCallback(() => {
        return (
            searchQuery !== "" ||
            showSelectedOnly ||
            !showBroadMarket ||
            !showSectors ||
            !showIndustries ||
            (viewMode === "forecaster" && forecasterFilterTab !== "all")
        );
    }, [searchQuery, showSelectedOnly, showBroadMarket, showSectors, showIndustries, viewMode, forecasterFilterTab]);

    const doesExternalFilterPass = useCallback((node: IRowNode) => {
        const rowData = node.data;
        const title = rowData["Theme/Index"] || "";

        // Category filter
        const category = getCategoryForTitle(title, ALL_CONFIGS);
        if (category === "broad-market" && !showBroadMarket) return false;
        if (category === "sectors" && !showSectors) return false;
        if (category === "industries" && !showIndustries) return false;

        // Show Selected Only filter
        if (showSelectedOnly && !selectedThemes.has(title)) {
            return false;
        }

        // Forecaster tab filter
        if (viewMode === "forecaster" && forecasterFilterTab !== "all") {
            const wave =
                rowData?.unified_wave ||
                getUnifiedWaveSignal({
                    b1w: Number(rowData?.breadth_1W_pct ?? 0),
                    b1d: Number(rowData?.breadth_1D_pct ?? 0),
                    b200: Number(rowData?.breadth_pctAbove200Sma ?? 0),
                    b1m: Number(rowData?.breadth_1M_pct ?? 0),
                    regime: rowData?.regime,
                });
            if (forecasterFilterTab === "waves_dips") {
                if (wave?.category !== "waves_dips") return false;
            } else if (forecasterFilterTab === "bull_trends") {
                if (wave?.code !== "sustained_bull" && wave?.category !== "trend_continuation") return false;
            }
        }

        if (searchQuery !== "") {
            if (!title.toLowerCase().includes(searchQuery.toLowerCase())) {
                return false;
            }
        }
        return true;
    }, [searchQuery, showSelectedOnly, selectedThemes, showBroadMarket, showSectors, showIndustries, viewMode, forecasterFilterTab]);

    useEffect(() => {
        if (gridRef.current?.api) {
            gridRef.current.api.onFilterChanged();
        }
    }, [searchQuery, showSelectedOnly, selectedThemes, showBroadMarket, showSectors, showIndustries, viewMode, forecasterFilterTab]);

    const clearFilters = () => {
        setSearchQuery("");
        setShowSelectedOnly(false);
        setShowBroadMarket(true);
        setShowSectors(true);
        setShowIndustries(true);
        setForecasterFilterTab("all");
        if (gridRef.current?.api) {
            gridRef.current.api.setFilterModel(null);
        }
    };

    const clearSelection = () => {
        setSelectedThemesArr([]);
        if (gridRef.current?.api) {
            gridRef.current.api.deselectAll();
        }
    };

    const isFiltered = searchQuery !== "" || showSelectedOnly || !showBroadMarket || !showSectors || !showIndustries || displayedCount < data.length;
    const selectionCount = selectedThemes.size;

    // Data validation check
    const globalLatestStr = globalLatestDate;
    let isStale = false;
    if (globalLatestStr) {
        const d = new Date(globalLatestStr + "T00:00:00");
        const now = new Date();
        const diffMs = now.getTime() - d.getTime();
        const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
        isStale = diffDays > 3;
    }

    return (
        <div className="flex flex-col gap-3">
            {/* Category Filters */}
            <div className="mb-1">
                <CategoryFilter
                    showBroadMarket={showBroadMarket}
                    showSectors={showSectors}
                    showIndustries={showIndustries}
                    onToggleBroadMarket={() => setShowBroadMarket(!showBroadMarket)}
                    onToggleSectors={() => setShowSectors(!showSectors)}
                    onToggleIndustries={() => setShowIndustries(!showIndustries)}
                />
            </div>

            <div role="toolbar" aria-label="Performance heatmap controls" className="flex flex-wrap justify-between pr-2 gap-y-2.5 gap-x-4 items-center">
                <div className="flex flex-wrap items-center gap-3 max-w-full">
                    {/* View Mode Switcher */}
                    <div
                        role="group"
                        aria-label="Performance view mode"
                        className="inline-flex items-center shrink-0 max-w-full overflow-x-auto bg-slate-900 border border-slate-700/80 rounded-lg p-0.5 shadow-sm"
                    >
                        <button
                            type="button"
                            aria-pressed={viewMode === "returns"}
                            onClick={() => setViewMode("returns")}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md transition-all font-medium whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 ${
                                viewMode === "returns"
                                    ? "bg-blue-600 text-white shadow-sm font-semibold"
                                    : "text-slate-400 hover:text-slate-200"
                            }`}
                        >
                            <TrendingUp size={13} aria-hidden="true" />
                            <span>Returns (%)</span>
                        </button>
                        <button
                            type="button"
                            aria-pressed={viewMode === "breadth"}
                            onClick={() => setViewMode("breadth")}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md transition-all font-medium whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 ${
                                viewMode === "breadth"
                                    ? "bg-blue-600 text-white shadow-sm font-semibold"
                                    : "text-slate-400 hover:text-slate-200"
                            }`}
                        >
                            <BarChart2 size={13} aria-hidden="true" />
                            <span>Breadth & Gainers</span>
                        </button>
                        <button
                            type="button"
                            aria-pressed={viewMode === "combined"}
                            onClick={() => setViewMode("combined")}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md transition-all font-medium whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 ${
                                viewMode === "combined"
                                    ? "bg-blue-600 text-white shadow-sm font-semibold"
                                    : "text-slate-400 hover:text-slate-200"
                            }`}
                        >
                            <Layers size={13} aria-hidden="true" />
                            <span>Combined</span>
                        </button>
                        <button
                            type="button"
                            aria-pressed={viewMode === "forecaster"}
                            onClick={() => setViewMode("forecaster")}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md transition-all font-medium whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
                                viewMode === "forecaster"
                                    ? "bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow-sm font-semibold"
                                    : "text-amber-400/90 hover:text-amber-300"
                            }`}
                        >
                            <Zap size={13} aria-hidden="true" className={viewMode === "forecaster" ? "text-amber-200 fill-amber-200" : ""} />
                            <span>Forecaster</span>
                        </button>
                    </div>

                    {/* Swing Trading Forecaster Toolbar (Concept Guide, Horizon & Filter Pills) */}
                    {viewMode === "forecaster" && (
                        <>
                            {/* Concept & Logic Guide Pop-out Trigger */}
                            <button
                                type="button"
                                onClick={() => {
                                    setActiveGuideConcept(null);
                                    setIsGuideOpen(true);
                                }}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40 text-xs font-semibold shadow-sm transition-all cursor-pointer whitespace-nowrap shrink-0"
                                title="Open Concept & Logic Guide explaining wave tags, formulas, institutional logic, and 12-year empirical edge"
                            >
                                <BookOpen size={13} aria-hidden="true" className="text-blue-400" />
                                <span>Concept & Logic Guide</span>
                            </button>

                            {/* Minimal Horizon Switcher */}
                            <div role="group" aria-label="Forecast horizon" className="inline-flex items-center bg-slate-900 border border-slate-700/80 rounded-lg p-0.5 shadow-sm shrink-0">
                                <span className="text-[11px] text-slate-400 font-medium px-2 flex items-center gap-1 whitespace-nowrap">
                                    <Clock size={11} aria-hidden="true" className="text-amber-400" />
                                    Horizon:
                                </span>
                                <button
                                    type="button"
                                    aria-pressed={swingHorizon === "2D"}
                                    onClick={() => setSwingHorizon("2D")}
                                    className={`px-2.5 py-1 text-xs rounded-md transition-all font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                                        swingHorizon === "2D"
                                            ? "bg-amber-500 text-slate-950 shadow-sm"
                                            : "text-slate-400 hover:text-slate-200"
                                    }`}
                                    title="Next-Day Entry held for 2 Days (T+1 to T+3)"
                                >
                                    2D Quick
                                </button>
                                <button
                                    type="button"
                                    aria-pressed={swingHorizon === "5D"}
                                    onClick={() => setSwingHorizon("5D")}
                                    className={`px-2.5 py-1 text-xs rounded-md transition-all font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                                        swingHorizon === "5D"
                                            ? "bg-amber-500 text-slate-950 shadow-sm"
                                            : "text-slate-400 hover:text-slate-200"
                                    }`}
                                    title="Next-Day Entry held for 5 Days / 1 Week (T+1 to T+6)"
                                >
                                    5D Swing (1W)
                                </button>
                                <button
                                    type="button"
                                    aria-pressed={swingHorizon === "10D"}
                                    onClick={() => setSwingHorizon("10D")}
                                    className={`px-2.5 py-1 text-xs rounded-md transition-all font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                                        swingHorizon === "10D"
                                            ? "bg-amber-500 text-slate-950 shadow-sm"
                                            : "text-slate-400 hover:text-slate-200"
                                    }`}
                                    title="Next-Day Entry held for 10 Days / 2 Weeks (T+1 to T+11)"
                                >
                                    10D Position (2W)
                                </button>
                            </div>

                            {/* One-click Filter Pills */}
                            <div role="group" aria-label="Wave filter presets" className="inline-flex items-center bg-slate-900/90 border border-slate-700/80 rounded-lg p-0.5 shadow-sm shrink-0">
                                <button
                                    type="button"
                                    aria-pressed={forecasterFilterTab === "all"}
                                    onClick={() => setForecasterFilterTab("all")}
                                    className={`px-2.5 py-1 text-xs rounded-md transition-all font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                                        forecasterFilterTab === "all"
                                            ? "bg-slate-700 text-white font-semibold shadow-sm"
                                            : "text-slate-400 hover:text-slate-200"
                                    }`}
                                >
                                    All (96)
                                </button>
                                <button
                                    type="button"
                                    aria-pressed={forecasterFilterTab === "waves_dips"}
                                    onClick={() => setForecasterFilterTab("waves_dips")}
                                    className={`px-2.5 py-1 text-xs rounded-md transition-all font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                                        forecasterFilterTab === "waves_dips"
                                            ? "bg-emerald-600 text-white font-semibold shadow-sm"
                                            : "text-emerald-400/90 hover:text-emerald-300"
                                    }`}
                                    title="Filter for Apex Waves, Springboard Waves, and Prime Dips"
                                >
                                    <Waves size={11} aria-hidden="true" />
                                    <span>Waves & Dips Only</span>
                                </button>
                                <button
                                    type="button"
                                    aria-pressed={forecasterFilterTab === "bull_trends"}
                                    onClick={() => setForecasterFilterTab("bull_trends")}
                                    className={`px-2.5 py-1 text-xs rounded-md transition-all font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                                        forecasterFilterTab === "bull_trends"
                                            ? "bg-cyan-600 text-white font-semibold shadow-sm"
                                            : "text-cyan-400/90 hover:text-cyan-300"
                                    }`}
                                    title="Filter for Sustained Bull Trends"
                                >
                                    <Flame size={11} aria-hidden="true" />
                                    <span>Bull Trends</span>
                                </button>
                            </div>

                            <div className="hidden xl:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900/80 border border-slate-800 text-[11px] text-slate-300 whitespace-nowrap shrink-0">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                <span>EOD Data: Signals for <strong className="text-white">Next-Day (T+1)</strong> Entry</span>
                            </div>
                        </>
                    )}

                    {/* Session Date Selector (Time-Travel / Replay) */}

                    <div className="relative" ref={dateDropdownRef}>
                        <button
                            onClick={() => setIsDateDropdownOpen(!isDateDropdownOpen)}
                            className={`flex items-center gap-2 px-3 py-1.5 text-xs rounded-lg border transition-all font-medium shadow-sm ${
                                selectedDate !== "latest"
                                    ? "bg-amber-500/20 border-amber-500/50 text-amber-200 ring-1 ring-amber-500/30"
                                    : "bg-slate-900 border-slate-700/80 text-slate-300 hover:border-slate-600"
                            }`}
                            title="Time-Travel: Replay dashboard metrics as of any past session from the last 250 trading days"
                        >
                            <Calendar size={13} className={selectedDate !== "latest" ? "text-amber-400" : "text-blue-400"} />
                            <span>
                                {selectedDate === "latest" ? (
                                    <>Session: <strong className="text-white font-semibold">{formatDateLabel(globalLatestDate)}</strong> <span className="text-[10px] text-emerald-400 font-bold ml-1 px-1.5 py-0.5 bg-emerald-950/80 rounded border border-emerald-800/80">LIVE</span></>
                                ) : (
                                    <>Replay: <strong className="text-amber-300 font-bold font-mono">{formatDateLabel(selectedDate)}</strong> {isLoadingHistory && <span className="text-[10px] text-amber-400/80 animate-pulse ml-1">(loading...)</span>}</>
                                )}
                            </span>
                            <ChevronDown size={12} className={`transition-transform duration-200 text-slate-400 ${isDateDropdownOpen ? "rotate-180" : ""}`} />
                        </button>

                        {isDateDropdownOpen && (
                            <div className="absolute left-0 top-full mt-2 w-72 bg-[#111118] border border-slate-700 rounded-lg shadow-2xl overflow-hidden z-50">
                                <div className="p-2 border-b border-slate-700/60 bg-slate-900/60">
                                    <div className="flex items-center justify-between mb-2">
                                        <span className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                                            <Calendar size={12} className="text-blue-400" />
                                            Session Replay
                                        </span>
                                        <span className="text-[10px] text-slate-500 font-mono">
                                            {selectableDates.length} trading days
                                        </span>
                                    </div>
                                    <div className="relative">
                                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" size={12} />
                                        <input
                                            type="text"
                                            placeholder="Search date (e.g. Oct 2026)..."
                                            value={dateSearchQuery}
                                            onChange={(e) => setDateSearchQuery(e.target.value)}
                                            className="w-full bg-slate-950/80 border border-slate-700/80 rounded py-1 pl-8 pr-6 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                        />
                                        {dateSearchQuery && (
                                            <button onClick={() => setDateSearchQuery("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300">
                                                <X size={10} />
                                            </button>
                                        )}
                                    </div>
                                </div>

                                <div className="p-1 max-h-64 overflow-y-auto">
                                    <button
                                        onClick={() => {
                                            setSelectedDate("latest");
                                            setIsDateDropdownOpen(false);
                                        }}
                                        className={`w-full flex items-center justify-between px-3 py-2 rounded text-xs transition-colors ${
                                            selectedDate === "latest"
                                                ? "bg-blue-600/20 text-blue-300 font-semibold border border-blue-500/30"
                                                : "text-slate-300 hover:bg-slate-800/60"
                                        }`}
                                    >
                                        <span className="flex items-center gap-2">
                                            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                                            Latest Session (Live)
                                        </span>
                                        <span className="text-[10px] text-slate-400 font-mono">{formatDateLabel(globalLatestDate)}</span>
                                    </button>

                                    <div className="my-1 border-t border-slate-800/80" />

                                    {isLoadingHistory && selectableDates.length === 0 ? (
                                        <div className="py-4 text-center text-xs text-slate-500">Loading historical dates...</div>
                                    ) : filteredDates.length === 0 ? (
                                        <div className="py-4 text-center text-xs text-slate-500">No dates match search</div>
                                    ) : (
                                        filteredDates.map((dStr) => {
                                            const isSelected = selectedDate === dStr;
                                            return (
                                                <button
                                                    key={dStr}
                                                    onClick={() => {
                                                        if (dStr === selectableDates[0]) {
                                                            setSelectedDate("latest");
                                                        } else {
                                                            setSelectedDate(dStr);
                                                        }
                                                        setIsDateDropdownOpen(false);
                                                    }}
                                                    className={`w-full flex items-center justify-between px-3 py-1.5 rounded text-xs transition-colors ${
                                                        isSelected
                                                            ? "bg-amber-500/20 text-amber-200 font-semibold border border-amber-500/40"
                                                            : "text-slate-300 hover:bg-slate-800/60"
                                                    }`}
                                                >
                                                    <span className="font-medium">{formatDateLabel(dStr)}</span>
                                                    <span className="text-[10px] text-slate-500 font-mono">{dStr}</span>
                                                </button>
                                            );
                                        })
                                    )}
                                </div>
                            </div>
                        )}
                    </div>

                    <div className="relative w-52 sm:w-60 shrink-0">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                        <input
                            type="text"
                            placeholder="Search themes/indices..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full bg-slate-900/50 border border-slate-700/50 rounded-md py-1.5 pl-9 pr-8 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500/50 placeholder:text-slate-600 transition-all font-medium"
                        />
                        {searchQuery && (
                            <button 
                                onClick={() => setSearchQuery("")}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                            >
                                <X size={12} />
                            </button>
                        )}
                    </div>

                    {/* Live Theme Count Badge */}
                    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-900/80 border border-slate-800 text-xs text-slate-400 whitespace-nowrap shadow-sm">
                        {displayedCount < data.length ? (
                            <span>
                                Showing <strong className="font-mono font-semibold text-blue-400">{displayedCount}</strong> of <span className="font-mono text-slate-300">{data.length}</span> themes
                            </span>
                        ) : (
                            <span>
                                <strong className="font-mono font-semibold text-slate-200">{data.length}</strong> themes
                            </span>
                        )}
                    </div>
                </div>

                <div className="flex flex-wrap gap-2.5 items-center ml-auto">
                    {isStale && (
                        <div className="bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[10px] px-2 py-1 rounded flex items-center gap-1.5 whitespace-nowrap shrink-0">
                            <AlertCircle size={12} aria-hidden="true" className="animate-pulse" />
                            <span>Syncing...</span>
                        </div>
                    )}

                    {selectionCount > 0 && (
                        <div className="flex items-center gap-2">
                            <button
                                onClick={() => setShowSelectedOnly(!showSelectedOnly)}
                                className={`flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-md border transition-all ${
                                    showSelectedOnly 
                                        ? "bg-blue-500/20 border-blue-500/40 text-blue-300 shadow-sm shadow-blue-500/10" 
                                        : "bg-slate-800/50 border-slate-700 text-slate-300 hover:bg-slate-700"
                                }`}
                            >
                                <CheckSquare size={13} />
                                Show Selected
                                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
                                    showSelectedOnly ? "bg-blue-500/30 text-blue-200" : "bg-slate-700 text-slate-400"
                                }`}>
                                    {selectionCount}
                                </span>
                            </button>
                            <button
                                onClick={clearSelection}
                                className="text-[10px] text-slate-500 hover:text-slate-300 transition-colors"
                                title="Clear selection"
                            >
                                <X size={12} />
                            </button>
                        </div>
                    )}

                    {(viewMode === "returns" || viewMode === "combined") && (
                        <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer text-nowrap select-none hover:text-slate-300 transition-colors">
                            <input
                                type="checkbox"
                                checked={showCagr}
                                onChange={(e) => setShowCagr(e.target.checked)}
                                className="rounded border-slate-600 bg-slate-800 text-blue-500 focus:ring-blue-500 h-3.5 w-3.5"
                            />
                            Annualize (CAGR)
                        </label>
                    )}

                    {isFiltered && (
                        <button 
                            onClick={clearFilters}
                            className="text-[11px] text-slate-400 hover:text-blue-400 transition-colors font-medium flex items-center gap-1 bg-slate-800/50 py-1 px-2 rounded border border-slate-700/50"
                        >
                            <X size={12} />
                            Clear All
                        </button>
                    )}

                    <div className="flex items-center gap-2">
                        {/* Open Tabs Button */}
                        <button
                            onClick={handleOpenTabs}
                            className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20 hover:border-emerald-500/50 transition-all duration-200"
                            title={selectedThemes.size > 0 ? `Open ${selectedThemes.size} themes in TradingView` : "Open all visible in TradingView tabs"}
                        >
                            <ExternalLink size={14} />
                            Open in TradingView
                        </button>

                        {/* Watchlist Copy Button with Presets & Batches */}
                        <CopyWatchlistButton
                            getTickers={getActiveTickers}
                        />

                        <CaptureScreenshot 
                            targetRef={tableRef}
                            filename={viewMode === "breadth" ? "Breadth_Heatmap" : viewMode === "combined" ? "Combined_Heatmap" : "Performance_Heatmap"}
                            label="Capture Heatmap"
                            onBeforeCapture={() => {
                                const api = gridRef.current?.api;
                                if (!api) return () => {};
                                api.setGridOption('domLayout', 'autoHeight');
                                return () => { api.setGridOption('domLayout', 'normal'); };
                            }}
                        />
                        
                        {activeColumnPicker && (
                            <ColumnPickerDropdown
                                buttonLabel="Columns"
                                ariaLabel={`Select ${viewMode} columns`}
                                accentColor="blue"
                                options={activeColumnPicker.options}
                                visibility={activeColumnPicker.visibility}
                                onToggle={(col) => activeColumnPicker.setVisibility((prev) => {
                                    const base = { ...activeColumnPicker.defaults, ...prev };
                                    return { ...base, [col]: !base[col] };
                                })}
                                onSelectAll={() => activeColumnPicker.setVisibility(buildColumnVisibilityMap(activeColumnPicker.options, true))}
                                onSelectNone={() => activeColumnPicker.setVisibility(buildColumnVisibilityMap(activeColumnPicker.options, false))}
                                onResetDefaults={() => activeColumnPicker.setVisibility(activeColumnPicker.defaults)}
                            />
                        )}
                    </div>
                </div>
            </div>
            
            {/* Historical Replay Banner */}
            {selectedDate !== "latest" && (
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs shadow-md">
                    <div className="flex items-center gap-2.5">
                        <span className="relative flex h-2.5 w-2.5">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-500"></span>
                        </span>
                        <span>
                            <strong className="text-amber-100 font-semibold">Historical Replay Active:</strong> Replaying complete market breadth and performance metrics as of trading session <strong className="text-amber-300 font-bold font-mono">{formatDateLabel(selectedDate)}</strong> ({selectedDate}).
                        </span>
                    </div>
                    <button
                        onClick={() => setSelectedDate("latest")}
                        className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/50 font-medium transition-all shadow-sm hover:bg-amber-500/40 cursor-pointer"
                    >
                        <RotateCcw size={12} />
                        Reset to Latest (Live)
                    </button>
                </div>
            )}
            
            <div 
                ref={tableRef} 
                className="bg-[#111118] border border-[#1e1e2e] rounded-lg overflow-hidden flex flex-col transition-all duration-300 min-h-[500px] w-full" 
                style={{ height: Math.max(Math.min(activeData.length * (viewMode === "returns" ? 36 : viewMode === "forecaster" ? 44 : 42) + 80, 840), 500) }}
            >
                <AgGridReact
                    ref={gridRef}
                    theme={myTheme}
                    rowData={activeData}
                    columnDefs={columnDefs}
                    defaultColDef={defaultColDef}
                    rowHeight={viewMode === "returns" ? 36 : viewMode === "forecaster" ? 44 : 42}
                    suppressCellFocus={true}
                    animateRows={false}
                    domLayout="normal"
                    rowSelection="multiple"
                    suppressRowClickSelection={true}
                    isExternalFilterPresent={isExternalFilterPresent}
                    doesExternalFilterPass={doesExternalFilterPass}
                    onSelectionChanged={onSelectionChanged}
                    onModelUpdated={(params: any) => {
                        setDisplayedCount(params.api.getDisplayedRowCount());
                    }}
                    onFilterChanged={(params: any) => {
                        setDisplayedCount(params.api.getDisplayedRowCount());
                    }}
                    onGridReady={(params: any) => {
                        setDisplayedCount(params.api.getDisplayedRowCount());
                        const storedState = window.localStorage.getItem(`agGridState_heatmap_${viewMode}`);
                        if (storedState) {
                            try {
                                const parsed = JSON.parse(storedState);
                                if (Array.isArray(parsed)) {
                                    const sortState = parsed
                                        .filter((s: any) => s.sort != null)
                                        .map((s: any) => ({ colId: s.colId, sort: s.sort, sortIndex: s.sortIndex }));
                                    if (sortState.length > 0) {
                                        params.api.applyColumnState({ state: sortState, applyOrder: false });
                                    }
                                }
                            } catch (e) { console.warn("Failed to apply AG grid sort state", e); }
                        }
                        params.api.forEachNode((node: IRowNode) => {
                            if (selectedThemes.has(node.data["Theme/Index"])) node.setSelected(true);
                        });
                    }}
                    onRowClicked={(event) => {
                        if (viewMode === "forecaster" && event.data) {
                            // Do not trigger drawer if user clicked checkbox, link, or button
                            const target = event.event?.target as HTMLElement | null;
                            if (target?.closest(".ag-selection-checkbox, .ag-checkbox-input, a, button, input")) {
                                return;
                            }
                            setDrawerSector(event.data["Theme/Index"]);
                            setDrawerRowData(event.data);
                            setIsDrawerOpen(true);
                        }
                    }}
                    onSortChanged={() => {
                        if (gridRef.current?.api) {
                            const state = gridRef.current.api.getColumnState();
                            const sortOnlyState = state
                                .filter((s: any) => s.sort != null)
                                .map((s: any) => ({ colId: s.colId, sort: s.sort, sortIndex: s.sortIndex }));
                            window.localStorage.setItem(`agGridState_heatmap_${viewMode}`, JSON.stringify(sortOnlyState));
                        }
                    }}
                />
            </div>

            {/* Top Swing Candidates Slide-Over Drawer */}
            <SectorSwingCandidatesDrawer
                isOpen={isDrawerOpen}
                onClose={() => setIsDrawerOpen(false)}
                sectorTitle={drawerSector}
                sectorRowData={drawerRowData}
                activeHorizon={swingHorizon}
                onHorizonChange={(h) => setSwingHorizon(h)}
                marketStatus={marketStatus}
                constituentPerformanceMap={constituentPerfMap}
            />

            {/* Wave Concept & Logic Guide Slide-Over Drawer */}
            <WaveConceptGuideDrawer
                isOpen={isGuideOpen}
                onClose={() => {
                    setIsGuideOpen(false);
                    setActiveGuideConcept(null);
                }}
                initialConceptId={activeGuideConcept}
            />
        </div>
    );
}
