import { AgGridReact } from "ag-grid-react";
import Link from "next/link";
import { useMemo, useState, useRef, useEffect, useCallback } from "react";
import type { ColDef, ColGroupDef, ValueFormatterParams, CellClassParams, IRowNode, SelectionChangedEvent, PostSortRowsParams } from "ag-grid-community";
import { AllCommunityModule, ModuleRegistry, themeQuartz } from "ag-grid-community";
import { makeTradingViewUrl, getTickerLabel } from "@/lib/utils";
import { getMetricValue, formatMetricReturn, getMetricColor, METRIC_DEFINITIONS } from "@/lib/metrics";
import { ChevronDown, Layers, Search, X, CheckSquare, ExternalLink, Zap } from "lucide-react";
import { CaptureScreenshot } from "@/components/common/CaptureScreenshot";
import { CopyWatchlistButton } from "@/components/common/CopyWatchlistButton";
import { ColumnPickerDropdown, type ColumnPickerOption } from "@/components/common/ColumnPickerDropdown";
import { DeliveryStreakBadge } from "@/components/common/DeliveryStreakBadge";
import { DeliveryStreakFilterBar } from "@/components/common/DeliveryStreakFilterBar";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { getIpoBadgeStyle, getIpoTier } from "@/lib/ipoTiers";
import {
    computeDeliveryStreakState,
    DEFAULT_DELIVERY_STREAK_FILTER,
    isDeliveryFilterActive,
    matchesDeliveryStreakFilters,
    type DeliveryStreakFilterConfig,
} from "@/lib/deliveryStreak";
import type { DelivHistEntry, WatchlistSectorSummary } from "@/types";
import type { StockSearchIndex } from "@/lib/data";
import {
    applyThemeCagr,
    buildWatchlistGridRows,
    isThemeSubRow,
    resolveTickerThemes,
    type ResolvedTickerThemes,
    type WatchlistGridRow,
} from "@/lib/themeMetrics";
import {
    SECTOR_COLUMN_DEFS,
    buildInitialSectorColumnState,
    buildSectorColDefs,
    categoryBadgeMeta,
} from "@/lib/sectorColumns";

ModuleRegistry.registerModules([AllCommunityModule]);

export interface ConstituentRow {
    ticker: string;
    [key: string]: number | string | boolean | DelivHistEntry[] | null | undefined;
}

interface ConstituentTableProps {
    data: ConstituentRow[];
    showCagr?: boolean;
    sectorSummaries?: Record<string, WatchlistSectorSummary>;
    stockSearchIndex?: StockSearchIndex;
    showSectorColumns?: boolean;
    onSelectWaveConcept?: (conceptCode: string) => void;
    defaultShowListingAge?: boolean;
}

interface TickerSectorResolved {
    themes: ResolvedTickerThemes;
    primarySummary: WatchlistSectorSummary | null;
}

const STOCK_COLUMN_DEFS: ColumnPickerOption[] = [
    ...METRIC_DEFINITIONS.map((m) => ({
        key: m.label,
        label: m.label,
        group: (m.label.startsWith("RS") || m.label === "IBD RS Rating") ? "Relative Strength" : "Returns",
    })),
    {
        key: "Delivery %",
        label: "Delivery %",
        group: "Volume & Delivery",
    },
    {
        key: "Deliv Streak",
        label: "Deliv Streak",
        group: "Volume & Delivery",
    },
    {
        key: "Listing Age",
        label: "Listing Age",
        group: "Signals & Listing",
    },
];

const stockColumnKeys = STOCK_COLUMN_DEFS.map((c) => c.key);

const fieldMap: Record<string, string> = {};
METRIC_DEFINITIONS.forEach(m => {
    fieldMap[m.label] = m.stockValue;
});

function buildDefaultStockColumnState(showListingAge: boolean = false): Record<string, boolean> {
    const initial: Record<string, boolean> = {};
    stockColumnKeys.forEach((c) => {
        initial[c] = c === "Listing Age" ? showListingAge : true;
    });
    return initial;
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

function returnFormatter(params: ValueFormatterParams): string {
    return formatMetricReturn(params.value == null || params.value === "" ? undefined : Number(params.value));
}

function returnCellClass(params: CellClassParams): string {
    if (params.value === null || params.value === undefined) return "text-gray-500";
    const v = Number(params.value);
    if (isNaN(v)) return "text-gray-500";
    const base = getMetricColor(v);
    return v !== 0 ? `${base} font-medium` : base;
}

export function ConstituentTable({
    data,
    showCagr = false,
    sectorSummaries,
    stockSearchIndex,
    showSectorColumns = true,
    onSelectWaveConcept,
    defaultShowListingAge = false,
}: ConstituentTableProps) {
    const hasSectorContext = Boolean(showSectorColumns && sectorSummaries && stockSearchIndex);

    const [showSelectedOnly, setShowSelectedOnly] = useLocalStorage("ct_showSelectedOnly", false);
    const [searchQuery, setSearchQuery] = useState("");
    const [streakFilter, setStreakFilter] = useState<DeliveryStreakFilterConfig>(DEFAULT_DELIVERY_STREAK_FILTER);
    const [displayedCount, setDisplayedCount] = useState<number>(data.length);

    useEffect(() => {
        setDisplayedCount(data.length);
    }, [data.length]);
    
    // Store as array since Set isn't easily serializable to JSON for localStorage
    const [selectedTickersArr, setSelectedTickersArr] = useLocalStorage<string[]>("ct_selectedTickers", []);
    const selectedTickers = useMemo(() => new Set(selectedTickersArr), [selectedTickersArr]);
    
    const gridRef = useRef<AgGridReact>(null);
    const tableRef = useRef<HTMLDivElement>(null);

    const [visibleColumns, setVisibleColumns] = useLocalStorage<Record<string, boolean>>(
        defaultShowListingAge ? "ct_visibleColumns_ipo" : "ct_visibleColumns",
        () => buildDefaultStockColumnState(defaultShowListingAge)
    );

    const mergedStockVisibility = useMemo<Record<string, boolean>>(
        () => ({
            ...buildDefaultStockColumnState(defaultShowListingAge),
            ...visibleColumns,
        }),
        [visibleColumns, defaultShowListingAge]
    );

    const [expandedTickersArr, setExpandedTickersArr] = useLocalStorage<string[]>(
        "ct_expandedMultiThemeTickers",
        []
    );
    const expandedTickers = useMemo(() => new Set(expandedTickersArr), [expandedTickersArr]);

    const toggleExpandedTicker = useCallback(
        (ticker: string) => {
            setExpandedTickersArr((prev) =>
                prev.includes(ticker) ? prev.filter((t) => t !== ticker) : [...prev, ticker]
            );
        },
        [setExpandedTickersArr]
    );

    const [visibleSectorColumns, setVisibleSectorColumns] = useLocalStorage<Record<string, boolean>>(
        "ct_visibleSectorColumns",
        () => ({
            sec_theme: true,
            ...buildInitialSectorColumnState(),
        })
    );

    const mergedSectorVisibility = useMemo<Record<string, boolean>>(
        () => ({
            sec_theme: true,
            ...buildInitialSectorColumnState(),
            ...visibleSectorColumns,
        }),
        [visibleSectorColumns]
    );

    const resolvedSectorMap = useMemo(() => {
        const map = new Map<string, TickerSectorResolved>();
        if (!hasSectorContext || !stockSearchIndex || !sectorSummaries) return map;
        for (const row of data) {
            if (!row?.ticker || map.has(row.ticker)) continue;
            const themes = resolveTickerThemes(row.ticker, stockSearchIndex);
            const rawSummary = themes.primary ? sectorSummaries[themes.primary.title] ?? null : null;
            const primarySummary = rawSummary ? applyThemeCagr(rawSummary, showCagr) : null;
            map.set(row.ticker, { themes, primarySummary });
        }
        return map;
    }, [hasSectorContext, data, stockSearchIndex, sectorSummaries, showCagr]);

    const multiThemeTickers = useMemo(() => {
        if (!hasSectorContext) return [];
        const tickers: string[] = [];
        for (const row of data) {
            if ((resolvedSectorMap.get(row.ticker)?.themes.secondaryCurated.length ?? 0) > 0) {
                tickers.push(row.ticker);
            }
        }
        return tickers;
    }, [hasSectorContext, data, resolvedSectorMap]);

    const allMultiThemeExpanded = useMemo(
        () => multiThemeTickers.length > 0 && multiThemeTickers.every((t) => expandedTickers.has(t)),
        [multiThemeTickers, expandedTickers]
    );

    const handleToggleExpandAllThemes = useCallback(() => {
        if (multiThemeTickers.length === 0) return;
        setExpandedTickersArr((prev) => {
            const currentSet = new Set(multiThemeTickers);
            if (allMultiThemeExpanded) {
                return prev.filter((t) => !currentSet.has(t));
            }
            const merged = new Set(prev);
            multiThemeTickers.forEach((t) => merged.add(t));
            return Array.from(merged);
        });
    }, [multiThemeTickers, allMultiThemeExpanded, setExpandedTickersArr]);

    const flattenedRows = useMemo<WatchlistGridRow<ConstituentRow>[]>(() => {
        if (!hasSectorContext || expandedTickers.size === 0) return data;
        return buildWatchlistGridRows(data, expandedTickers, resolvedSectorMap);
    }, [data, hasSectorContext, expandedTickers, resolvedSectorMap]);

    const getRowSectorSummary = useCallback(
        (rowData: any): WatchlistSectorSummary | null => {
            if (!rowData) return null;
            if (isThemeSubRow(rowData)) {
                const raw = sectorSummaries?.[rowData._subThemeTag.title] ?? null;
                return raw ? applyThemeCagr(raw, showCagr) : null;
            }
            if (!rowData.ticker) return null;
            return resolvedSectorMap.get(rowData.ticker)?.primarySummary ?? null;
        },
        [resolvedSectorMap, sectorSummaries, showCagr]
    );

    const stockPickerOptions = useMemo<ColumnPickerOption[]>(
        () => STOCK_COLUMN_DEFS,
        []
    );

    const sectorPickerOptions = useMemo<ColumnPickerOption[]>(
        () => [
            { key: "sec_theme", label: "Sector / Theme Pill", group: "Breadth & Context" },
            ...SECTOR_COLUMN_DEFS.map((d) => ({
                key: d.key,
                label: d.label,
                group: d.group,
            })),
        ],
        []
    );

    const countDisplayedParents = useCallback(
        (api: { forEachNodeAfterFilter: (cb: (node: IRowNode) => void) => void }) => {
            let count = 0;
            api.forEachNodeAfterFilter((node) => {
                if (!isThemeSubRow(node.data)) count++;
            });
            setDisplayedCount(count);
        },
        []
    );

    const onSelectionChanged = useCallback((event: SelectionChangedEvent) => {
        const selectedNodes = event.api.getSelectedNodes();
        const selectedIds = selectedNodes
            .filter((node) => !isThemeSubRow(node.data))
            .map((node) => node.data.ticker);
        setSelectedTickersArr(selectedIds);
    }, [setSelectedTickersArr]);

    const getGridTickers = useCallback((): string[] => {
        const api = gridRef.current?.api;
        if (!api) return data.map(r => r.ticker);

        const tickers: string[] = [];
        api.forEachNodeAfterFilterAndSort((node) => {
            if (node.data?.ticker && !isThemeSubRow(node.data)) {
                tickers.push(node.data.ticker);
            }
        });
        return tickers.length > 0 ? tickers : data.map(r => r.ticker);
    }, [data]);

    const handleOpenTabs = useCallback(() => {
        const activeTickers = getGridTickers();
        const tickersToOpen = selectedTickers.size > 0 
            ? Array.from(selectedTickers) 
            : activeTickers;

        if (tickersToOpen.length === 0) return;

        // Limit opening tabs to 25 to prevent browser hanging
        if (tickersToOpen.length > 25) {
            alert(`Opening ${tickersToOpen.length} tabs might slow down your browser. Please use the "Copy Watchlist" button instead and paste it directly into TradingView.`);
            return;
        }

        // Open tabs with a staggered delay to help browser process popups
        tickersToOpen.forEach((ticker, index) => {
            setTimeout(() => {
                const url = makeTradingViewUrl(ticker);
                window.open(url, "_blank");
            }, index * 150); // 150ms stagger
        });
    }, [selectedTickers, data]);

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
        return from.replace(/\.(NS|BO)$/i, "").toLowerCase().trim();
    },
};

const themeFilterParams = {
    filterOptions: ["contains", "startsWith", "endsWith", "equals", "notEqual"],
    defaultOption: "contains",
    buttons: ["apply", "reset"],
    closeOnApply: true,
    textFormatter: (from: string) => (from ? from.toLowerCase().trim() : ""),
};

    const columnDefs = useMemo<(ColDef | ColGroupDef)[]>(() => {
        const checkboxCol: ColDef = {
            headerName: "",
            field: "checkbox",
            headerCheckboxSelection: true,
            checkboxSelection: (params) => !isThemeSubRow(params.data),
            pinned: "left",
            width: 48,
            maxWidth: 48,
            suppressHeaderMenuButton: true,
            suppressHeaderFilterButton: true,
            resizable: false,
            sortable: false,
            filter: false,
            flex: 0,
        };

        const tickerCol: ColDef = {
            headerName: "Ticker",
            field: "ticker",
            pinned: "left",
            width: defaultShowListingAge ? 225 : 180,
            minWidth: defaultShowListingAge ? 195 : 160,
            filter: "agTextColumnFilter",
            filterParams: textFilterParams,
            filterValueGetter: (params) => getTickerLabel(params.data?.ticker ?? ""),
            cellRenderer: (params: { value: string; data: WatchlistGridRow<ConstituentRow> }) => {
                if (isThemeSubRow(params.data)) {
                    const sub = params.data;
                    return (
                        <div className="flex items-center h-full pl-2 pr-1 text-[11px] text-slate-500 font-mono select-none">
                            <span className="inline-flex items-center gap-1.5 truncate">
                                <span className="text-purple-400/75 shrink-0" aria-hidden="true">
                                    {sub._isLastSubRow ? "└" : "├"}
                                </span>
                                <span className="truncate text-slate-500">
                                    {getTickerLabel(sub._parentTicker)} · #{sub._subIndex + 2}
                                </span>
                            </span>
                        </div>
                    );
                }
                if (!params.value) return null;
                const row = params.data as Record<string, unknown>;
                const url = makeTradingViewUrl(params.value);
                const label = getTickerLabel(params.value);
                const isIpo = Boolean(row?.is_ipo);
                const listingDays = typeof row?.listing_days === "number" ? row.listing_days : null;
                const ipoBadge = getIpoBadgeStyle(listingDays, isIpo);
                const isLead = Boolean(row?.rs_lead_breakout);
                const wasRenamed = Boolean(row?.wasRenamed);
                const activeTicker = row?.activeTicker ? getTickerLabel(String(row.activeTicker)) : null;
                return (
                    <div className="flex items-center gap-1.5 font-sans h-full">
                        <a href={url} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:text-blue-300 underline font-medium">
                            {label}
                        </a>
                        {wasRenamed && activeTicker && (
                            <span 
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 shrink-0" 
                                title={`Renamed on NSE to ${activeTicker}`}
                            >
                                → {activeTicker}
                            </span>
                        )}
                        {ipoBadge && (
                            <span 
                                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold border ${ipoBadge.badgeBg} ${ipoBadge.badgeText} ${ipoBadge.badgeBorder}`} 
                                title={ipoBadge.tooltip}
                            >
                                {ipoBadge.label}
                            </span>
                        )}
                        {isLead && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-gradient-to-r from-amber-500/15 to-orange-500/15 text-amber-300 border border-amber-500/40 rounded text-[10px] font-bold tracking-wide shadow-sm" title="RS Lead Breakout: Absolute RS Line at 52-week High ahead of price">
                                <Zap className="w-2.5 h-2.5 text-amber-400 fill-amber-400 shrink-0" />
                                <span>RS Lead</span>
                            </span>
                        )}
                    </div>
                );
            },
        };

        const stockMetricCols: ColDef[] = [];
        for (const col of stockColumnKeys) {
            if (col === "Listing Age") {
                stockMetricCols.push({
                    headerName: "Listing Age",
                    field: "listing_days",
                    valueGetter: (params) => {
                        if (isThemeSubRow(params.data)) return null;
                        const raw = params.data?.listing_days;
                        if (raw === null || raw === undefined || raw === "") return null;
                        const num = Number(raw);
                        return isNaN(num) ? null : num;
                    },
                    hide: !mergedStockVisibility["Listing Age"],
                    width: 150,
                    minWidth: 136,
                    sortable: true,
                    filter: "agNumberColumnFilter",
                    filterParams: numberFilterParams,
                    filterValueGetter: (params) => {
                        const sourceRow = isThemeSubRow(params.data) ? params.data._parentRow : params.data;
                        const val = sourceRow?.listing_days;
                        if (val === null || val === undefined || val === "") return null;
                        const num = Number(val);
                        return isNaN(num) ? null : num;
                    },
                    cellRenderer: (params: { value: number | null; data: WatchlistGridRow<ConstituentRow> }) => {
                        if (isThemeSubRow(params.data)) return null;
                        if (params.value === null || params.value === undefined) return <span className="text-gray-500 font-mono">—</span>;
                        const days = Number(params.value);
                        const tier = getIpoTier(days, Boolean((params.data as Record<string, unknown>)?.is_ipo ?? true));
                        const textCls = tier ? tier.badgeText : "text-slate-300";
                        return (
                            <span className={`font-mono text-xs font-semibold ${textCls}`} title={tier ? `${tier.label} (${tier.badgeTag})` : "Seasoned"}>
                                {days}d
                            </span>
                        );
                    },
                });
                continue;
            }
            if (col === "Delivery %") {
                stockMetricCols.push({
                    headerName: "Delivery %",
                    field: "deliv_pct",
                    valueGetter: (params) => {
                        if (isThemeSubRow(params.data)) return null;
                        const raw = params.data?.deliv_pct;
                        if (raw === null || raw === undefined || raw === "") return null;
                        const num = Number(raw);
                        return isNaN(num) ? null : num;
                    },
                    hide: !mergedStockVisibility["Delivery %"],
                    width: 136,
                    minWidth: 122,
                    sortable: true,
                    filter: "agNumberColumnFilter",
                    filterParams: numberFilterParams,
                    filterValueGetter: (params) => {
                        const sourceRow = isThemeSubRow(params.data) ? params.data._parentRow : params.data;
                        const val = sourceRow?.deliv_pct;
                        if (val === null || val === undefined || val === "") return null;
                        const num = Number(val);
                        return isNaN(num) ? null : num;
                    },
                    headerTooltip: "Daily Delivery Volume Percentage (DELIV_PER %)",
                    cellRenderer: (params: { value: number | null; data: WatchlistGridRow<ConstituentRow> }) => {
                        if (isThemeSubRow(params.data)) return null;
                        if (params.value === null || params.value === undefined || isNaN(params.value)) {
                            return <span className="text-gray-500 font-mono">—</span>;
                        }
                        const v = Number(params.value);
                        const color =
                            v >= 60 ? "text-emerald-400 font-semibold" :
                            v >= 45 ? "text-cyan-300 font-medium" :
                            "text-slate-300";
                        return <span className={`font-mono ${color}`}>{v.toFixed(1)}%</span>;
                    },
                });
                continue;
            }
            if (col === "Deliv Streak") {
                stockMetricCols.push({
                    headerName: `Deliv Streak (≥${streakFilter.threshold}%)`,
                    colId: "deliv_streak",
                    valueGetter: (params) => {
                        if (isThemeSubRow(params.data)) return null;
                        return computeDeliveryStreakState({
                            delivHist: params.data?.deliv_hist as DelivHistEntry[] | null | undefined,
                            delivPct: params.data?.deliv_pct as number | null | undefined,
                            fallbackStreak: params.data?.deliv_streak as number | null | undefined,
                            volSurge: params.data?.vol_surge as number | null | undefined,
                            delivSurge: params.data?.deliv_surge as number | null | undefined,
                            threshold: streakFilter.threshold,
                        }).streak;
                    },
                    hide: !mergedStockVisibility["Deliv Streak"],
                    width: 186,
                    minWidth: 168,
                    sortable: true,
                    filter: "agNumberColumnFilter",
                    filterParams: numberFilterParams,
                    filterValueGetter: (params) => {
                        const sourceRow = isThemeSubRow(params.data) ? params.data._parentRow : params.data;
                        return computeDeliveryStreakState({
                            delivHist: sourceRow?.deliv_hist as DelivHistEntry[] | null | undefined,
                            delivPct: sourceRow?.deliv_pct as number | null | undefined,
                            fallbackStreak: sourceRow?.deliv_streak as number | null | undefined,
                            volSurge: sourceRow?.vol_surge as number | null | undefined,
                            delivSurge: sourceRow?.deliv_surge as number | null | undefined,
                            threshold: streakFilter.threshold,
                        }).streak;
                    },
                    headerTooltip: `Consecutive sessions with Delivery % ≥ ${streakFilter.threshold}% (EQ non-T2T only; hover badge for daily breakdown)`,
                    cellRenderer: (params: { data: WatchlistGridRow<ConstituentRow> }) => {
                        if (isThemeSubRow(params.data)) return null;
                        const row = params.data;
                        const st = computeDeliveryStreakState({
                            delivHist: row?.deliv_hist as DelivHistEntry[] | null | undefined,
                            delivPct: row?.deliv_pct as number | null | undefined,
                            fallbackStreak: row?.deliv_streak as number | null | undefined,
                            volSurge: row?.vol_surge as number | null | undefined,
                            delivSurge: row?.deliv_surge as number | null | undefined,
                            threshold: streakFilter.threshold,
                        });
                        return (
                            <div className="flex items-center justify-end h-full">
                                <DeliveryStreakBadge
                                    state={st}
                                    threshold={streakFilter.threshold}
                                    ticker={row?.ticker}
                                />
                            </div>
                        );
                    },
                });
                continue;
            }

            const mappedField = fieldMap[col];
            if (col === "RS Rating" || col === "IBD RS Rating") {
                stockMetricCols.push({
                    headerName: "RS Rating",
                    field: "ibd_rs_rating",
                    valueGetter: (params) => (isThemeSubRow(params.data) ? null : params.data?.ibd_rs_rating ?? null),
                    hide: !mergedStockVisibility[col],
                    width: 145,
                    minWidth: 135,
                    cellRenderer: (params: { value: number | null; data: WatchlistGridRow<ConstituentRow> }) => {
                        if (isThemeSubRow(params.data)) return null;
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
                        const sourceRow = isThemeSubRow(params.data) ? params.data._parentRow : params.data;
                        const val = sourceRow?.ibd_rs_rating;
                        if (val === null || val === undefined || val === "") return null;
                        const num = Number(val);
                        return isNaN(num) ? null : num;
                    },
                });
            } else {
                const isCagrCol = mappedField === "3Y" || mappedField === "5Y" || col === "3 Years" || col === "5 Years";
                const colWidth = isCagrCol && showCagr ? 152 : col.startsWith("RS") ? 132 : 122;
                const colMinWidth = col.startsWith("RS") ? 118 : 110;
                stockMetricCols.push({
                    headerName: isCagrCol && showCagr ? `${col} (CAGR)` : col,
                    field: mappedField,
                    valueGetter: (params) =>
                        isThemeSubRow(params.data)
                            ? null
                            : getMetricValue(params.data as Record<string, unknown>, mappedField),
                    hide: !mergedStockVisibility[col],
                    width: colWidth,
                    minWidth: colMinWidth,
                    valueFormatter: (params) => (isThemeSubRow(params.data) ? "" : returnFormatter(params)),
                    cellClass: (params) => (isThemeSubRow(params.data) ? "" : returnCellClass(params)),
                    sortable: true,
                    filter: "agNumberColumnFilter",
                    filterParams: numberFilterParams,
                    filterValueGetter: (params) => {
                        const sourceRow = isThemeSubRow(params.data) ? params.data._parentRow : params.data;
                        return getMetricValue(sourceRow as Record<string, unknown>, mappedField);
                    },
                });
            }
        }

        if (!hasSectorContext) {
            return [checkboxCol, tickerCol, ...stockMetricCols];
        }

        const sectorThemeCol: ColDef = {
            headerName: "Sector / Theme",
            colId: "sec_theme",
            hide: !mergedSectorVisibility.sec_theme,
            width: 265,
            minWidth: 210,
            sortable: true,
            filter: "agTextColumnFilter",
            filterParams: themeFilterParams,
            valueGetter: (params) => {
                if (isThemeSubRow(params.data)) {
                    return params.data._subThemeTag.title;
                }
                const resolved = resolvedSectorMap.get(params.data?.ticker);
                return resolved?.themes.primary?.title ?? "";
            },
            filterValueGetter: (params) => {
                if (isThemeSubRow(params.data)) {
                    return params.data._subThemeTag.title;
                }
                const resolved = resolvedSectorMap.get(params.data?.ticker);
                return resolved ? resolved.themes.allThemes.map((t) => t.title).join(" ") : "";
            },
            cellRenderer: (params: { data?: WatchlistGridRow<ConstituentRow> }) => {
                if (!params.data) return null;
                if (isThemeSubRow(params.data)) {
                    const sub = params.data._subThemeTag;
                    const meta = categoryBadgeMeta(sub.category);
                    return (
                        <div className="flex items-center justify-between gap-1.5 font-sans h-full min-w-0 pl-1.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-purple-400/75 font-mono text-xs shrink-0" aria-hidden="true">
                                    {params.data._isLastSubRow ? "└" : "├"}
                                </span>
                                <Link
                                    href={sub.path}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border truncate hover:brightness-125 transition-all focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-400 ${meta.classes}`}
                                    title={`${sub.title} (${meta.label}) — Click to open theme page`}
                                >
                                    <span className="truncate">{sub.title}</span>
                                </Link>
                            </div>
                            <span className="text-[10px] font-mono text-slate-500 shrink-0">
                                {meta.label}
                            </span>
                        </div>
                    );
                }

                const ticker = params.data.ticker;
                if (!ticker) return null;
                const resolved = resolvedSectorMap.get(ticker);
                const primary = resolved?.themes.primary;
                if (!primary) {
                    return (
                        <div className="flex items-center h-full">
                            <span className="text-slate-500 text-xs font-mono">Unmapped</span>
                        </div>
                    );
                }
                const secondary = resolved?.themes.secondaryCurated ?? [];
                const meta = categoryBadgeMeta(primary.category);
                const isExpanded = expandedTickers.has(ticker);
                const label = getTickerLabel(ticker);
                return (
                    <div className="flex items-center gap-1.5 font-sans h-full min-w-0">
                        <Link
                            href={primary.path}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border truncate hover:brightness-125 transition-all focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-400 ${meta.classes}`}
                            title={
                                primary.category === "broad-market"
                                    ? `${primary.title} (Broad-market fallback — no curated sector/industry)`
                                    : `${primary.title} (${meta.label}) — Click to open theme page`
                            }
                        >
                            <span className="truncate">{primary.title}</span>
                        </Link>
                        {secondary.length > 0 && (
                            <button
                                type="button"
                                aria-expanded={isExpanded}
                                aria-label={
                                    isExpanded
                                        ? `Collapse ${secondary.length} more themes for ${label}`
                                        : `Expand ${secondary.length} more themes for ${label}`
                                }
                                onClick={(e) => {
                                    e.stopPropagation();
                                    toggleExpandedTicker(ticker);
                                }}
                                className={`inline-flex items-center gap-1 px-1.5 min-h-6 rounded text-[10px] font-mono font-semibold border shrink-0 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-purple-400 ${
                                    isExpanded
                                        ? "bg-purple-500/25 text-purple-200 border-purple-500/50 hover:bg-purple-500/35"
                                        : "bg-slate-800/90 text-slate-300 border-slate-700 hover:bg-purple-500/20 hover:text-purple-200 hover:border-purple-500/40"
                                }`}
                                title={`${isExpanded ? "Hide" : "Expand"} ${secondary.length} more theme${secondary.length > 1 ? "s" : ""}: ${secondary
                                    .map((t) => `${t.title} (${categoryBadgeMeta(t.category).label})`)
                                    .join(", ")}`}
                            >
                                <span>+{secondary.length}</span>
                                <ChevronDown
                                    size={10}
                                    aria-hidden="true"
                                    className={`transition-transform duration-150 ${isExpanded ? "rotate-180" : ""}`}
                                />
                            </button>
                        )}
                    </div>
                );
            },
        };

        const sectorMetricCols = buildSectorColDefs({
            visibleColumns: mergedSectorVisibility,
            showCagr,
            getSectorSummary: getRowSectorSummary,
            onSelectWaveConcept,
        });

        return [
            checkboxCol,
            tickerCol,
            {
                headerName: "Stock Metrics",
                headerClass: "text-blue-300 font-semibold",
                children: stockMetricCols,
            },
            {
                headerName: "Sector / Theme Context",
                headerClass: "text-purple-300 font-semibold",
                children: [sectorThemeCol, ...sectorMetricCols],
            },
        ];
    }, [
        mergedStockVisibility,
        showCagr,
        hasSectorContext,
        mergedSectorVisibility,
        resolvedSectorMap,
        getRowSectorSummary,
        onSelectWaveConcept,
        expandedTickers,
        toggleExpandedTicker,
        streakFilter.threshold,
        defaultShowListingAge,
    ]);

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

    const toggleColumn = useCallback((col: string) => {
        setVisibleColumns((prev) => {
            const base = { ...buildDefaultStockColumnState(defaultShowListingAge), ...prev };
            return { ...base, [col]: !base[col] };
        });
    }, [setVisibleColumns, defaultShowListingAge]);

    const toggleSectorColumn = useCallback((col: string) => {
        const defaultMap: Record<string, boolean> = {
            sec_theme: true,
            ...buildInitialSectorColumnState(),
        };
        setVisibleSectorColumns(prev => ({
            ...prev,
            [col]: !(prev[col] ?? defaultMap[col] ?? false),
        }));
    }, [setVisibleSectorColumns]);

    const selectAllSectorColumns = useCallback(() => {
        const next: Record<string, boolean> = { sec_theme: true };
        SECTOR_COLUMN_DEFS.forEach((d) => { next[d.key] = true; });
        setVisibleSectorColumns(next);
    }, [setVisibleSectorColumns]);

    const selectNoSectorColumns = useCallback(() => {
        const next: Record<string, boolean> = { sec_theme: false };
        SECTOR_COLUMN_DEFS.forEach((d) => { next[d.key] = false; });
        setVisibleSectorColumns(next);
    }, [setVisibleSectorColumns]);

    const resetDefaultSectorColumns = useCallback(() => {
        setVisibleSectorColumns({
            sec_theme: true,
            ...buildInitialSectorColumnState(),
        });
    }, [setVisibleSectorColumns]);

    const isExternalFilterPresent = useCallback(() => {
        return (
            searchQuery !== "" ||
            showSelectedOnly ||
            streakFilter.minStreak > 0 ||
            streakFilter.volConfirmedOnly ||
            streakFilter.risingOnly
        );
    }, [searchQuery, showSelectedOnly, streakFilter.minStreak, streakFilter.volConfirmedOnly, streakFilter.risingOnly]);

    const doesExternalFilterPass = useCallback((node: IRowNode) => {
        const raw = node.data as WatchlistGridRow<ConstituentRow>;
        const rowData = isThemeSubRow(raw) ? raw._parentRow : raw;
        
        // Show Selected Only filter
        if (showSelectedOnly && !selectedTickers.has(rowData.ticker)) {
            return false;
        }
        
        // Search Filter (matches ticker or mapped sector/theme names)
        if (searchQuery !== "") {
            const q = searchQuery.toLowerCase();
            const ticker = (rowData.ticker || "").toLowerCase();
            const resolved = resolvedSectorMap.get(rowData.ticker);
            const themeMatch = resolved
                ? resolved.themes.allThemes.some((t) => t.title.toLowerCase().includes(q))
                : false;
            if (!ticker.includes(q) && !themeMatch) {
                return false;
            }
        }

        // Delivery Streak filter (dynamic threshold, minStreak, Vol >= 1.2x, Rising Only)
        if (streakFilter.minStreak > 0 || streakFilter.volConfirmedOnly || streakFilter.risingOnly) {
            const st = computeDeliveryStreakState({
                delivHist: rowData?.deliv_hist as DelivHistEntry[] | null | undefined,
                delivPct: rowData?.deliv_pct as number | null | undefined,
                fallbackStreak: rowData?.deliv_streak as number | null | undefined,
                volSurge: rowData?.vol_surge as number | null | undefined,
                delivSurge: rowData?.deliv_surge as number | null | undefined,
                threshold: streakFilter.threshold,
            });
            if (!matchesDeliveryStreakFilters(st, streakFilter)) {
                return false;
            }
        }
        
        return true;
    }, [searchQuery, showSelectedOnly, selectedTickers, resolvedSectorMap, streakFilter]);

    const postSortRows = useCallback(
        (params: PostSortRowsParams<WatchlistGridRow<ConstituentRow>>) => {
            if (!hasSectorContext || expandedTickers.size === 0) return;
            const parents: IRowNode<WatchlistGridRow<ConstituentRow>>[] = [];
            const childrenByParent = new Map<string, IRowNode<WatchlistGridRow<ConstituentRow>>[]>();
            for (const node of params.nodes) {
                if (isThemeSubRow(node.data)) {
                    const arr = childrenByParent.get(node.data._parentTicker);
                    if (arr) arr.push(node);
                    else childrenByParent.set(node.data._parentTicker, [node]);
                } else {
                    parents.push(node);
                }
            }
            if (childrenByParent.size === 0) return;

            const activeSectorSort = params.api
                .getColumnState()
                .some((s) => s.sort != null && s.colId?.startsWith("sec_"));

            const ordered: IRowNode<WatchlistGridRow<ConstituentRow>>[] = [];
            for (const pNode of parents) {
                ordered.push(pNode);
                const parentTicker = pNode.data && !isThemeSubRow(pNode.data) ? pNode.data.ticker : null;
                const kids = parentTicker ? childrenByParent.get(parentTicker) : undefined;
                if (kids && kids.length > 0) {
                    if (!activeSectorSort) {
                        kids.sort((a, b) => {
                            const sa = isThemeSubRow(a.data) ? a.data._subIndex : 0;
                            const sb = isThemeSubRow(b.data) ? b.data._subIndex : 0;
                            return sa - sb;
                        });
                    }
                    ordered.push(...kids);
                }
            }
            params.nodes.length = 0;
            params.nodes.push(...ordered);
        },
        [hasSectorContext, expandedTickers]
    );

    useEffect(() => {
        if (gridRef.current?.api) {
            gridRef.current.api.onFilterChanged();
            gridRef.current.api.refreshCells({ columns: ["deliv_streak"], force: true });
        }
    }, [searchQuery, showSelectedOnly, selectedTickers, streakFilter]);

    const clearFilters = () => {
        setSearchQuery("");
        setShowSelectedOnly(false);
        setStreakFilter(DEFAULT_DELIVERY_STREAK_FILTER);
        if (gridRef.current?.api) {
            gridRef.current.api.setFilterModel(null);
        }
    };

    const clearSelection = () => {
        setSelectedTickersArr([]);
        if (gridRef.current?.api) {
            gridRef.current.api.deselectAll();
        }
    };

    const isFiltered =
        searchQuery !== "" ||
        showSelectedOnly ||
        isDeliveryFilterActive(streakFilter) ||
        displayedCount < data.length;
    const selectionCount = selectedTickers.size;

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap justify-between pr-2 gap-y-3 gap-x-6 items-center">
                <div className="flex items-center gap-3 flex-1 min-w-[280px]">
                    <div className="relative flex-1 max-w-xs">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                        <input
                            type="text"
                            placeholder={hasSectorContext ? "Search stocks or sector..." : "Search stocks..."}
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

                    {/* Live Stock Count Badge */}
                    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-900/80 border border-slate-800 text-xs text-slate-400 whitespace-nowrap shadow-sm">
                        {displayedCount < data.length ? (
                            <span>
                                Showing <strong className="font-mono font-semibold text-blue-400">{displayedCount}</strong> of <span className="font-mono text-slate-300">{data.length}</span> stocks
                            </span>
                        ) : (
                            <span>
                                <strong className="font-mono font-semibold text-slate-200">{data.length}</strong> stocks
                            </span>
                        )}
                    </div>
                </div>

                <div className="flex flex-wrap gap-3 items-center">
                    {selectionCount > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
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

                    {isFiltered && (
                        <button 
                            onClick={clearFilters}
                            className="text-[11px] text-slate-400 hover:text-blue-400 transition-colors font-medium flex items-center gap-1 bg-slate-800/50 py-1 px-2 rounded border border-slate-700/50"
                        >
                            <X size={12} />
                            Clear All
                        </button>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                        {/* Open Tabs Button */}
                        <button
                            onClick={handleOpenTabs}
                            className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20 hover:border-emerald-500/50 transition-all duration-200"
                            title={selectedTickers.size > 0 ? `Open ${selectedTickers.size} tabs in TradingView` : "Open all visible in TradingView tabs"}
                        >
                            <ExternalLink size={14} />
                            Open in TradingView
                        </button>

                        {/* Watchlist Copy Button with Presets & Batches */}
                        <CopyWatchlistButton
                            getTickers={getGridTickers}
                            selectedTickers={selectedTickers}
                        />

                        <CaptureScreenshot 
                            targetRef={tableRef}
                            filename="Constituent_Table"
                            label="Capture Table"
                            onBeforeCapture={() => {
                                const api = gridRef.current?.api;
                                if (!api) return () => {};
                                api.setGridOption('domLayout', 'autoHeight');
                                return () => { api.setGridOption('domLayout', 'normal'); };
                            }}
                        />
                        
                        {hasSectorContext && multiThemeTickers.length > 0 && (
                            <button
                                type="button"
                                onClick={handleToggleExpandAllThemes}
                                aria-pressed={allMultiThemeExpanded}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border transition-colors shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-400 ${
                                    allMultiThemeExpanded
                                        ? "bg-purple-500/20 border-purple-500/45 text-purple-200 hover:bg-purple-500/30"
                                        : "bg-slate-800/60 border-slate-700 text-slate-300 hover:bg-slate-700"
                                }`}
                                title={
                                    allMultiThemeExpanded
                                        ? "Collapse all expanded secondary themes"
                                        : `Expand secondary themes for all ${multiThemeTickers.length} multi-theme stocks`
                                }
                            >
                                <Layers size={13} className="text-purple-400" aria-hidden="true" />
                                <span>
                                    {allMultiThemeExpanded
                                        ? "Collapse Themes"
                                        : `Expand Themes (${multiThemeTickers.length})`}
                                </span>
                            </button>
                        )}

                        <ColumnPickerDropdown
                            buttonLabel={hasSectorContext ? "Stock Columns" : "Columns"}
                            ariaLabel={hasSectorContext ? "Customize stock columns" : "Customize columns"}
                            accentColor="blue"
                            options={stockPickerOptions}
                            visibility={mergedStockVisibility}
                            onToggle={toggleColumn}
                            onSelectAll={() => setVisibleColumns(buildDefaultStockColumnState(true))}
                            onSelectNone={() => {
                                const noneSelected: Record<string, boolean> = {};
                                stockColumnKeys.forEach(c => { noneSelected[c] = false; });
                                setVisibleColumns(noneSelected);
                            }}
                            onResetDefaults={() => setVisibleColumns(buildDefaultStockColumnState(defaultShowListingAge))}
                        />

                        {hasSectorContext && (
                            <ColumnPickerDropdown
                                buttonLabel="Sector Columns"
                                ariaLabel="Customize inline sector columns"
                                accentColor="purple"
                                options={sectorPickerOptions}
                                visibility={mergedSectorVisibility}
                                onToggle={toggleSectorColumn}
                                onSelectAll={selectAllSectorColumns}
                                onSelectNone={selectNoSectorColumns}
                                onResetDefaults={resetDefaultSectorColumns}
                            />
                        )}
                    </div>
                </div>
            </div>

            {/* Delivery Streak Quick Filter Bar */}
            {mergedStockVisibility["Deliv Streak"] !== false && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                    <DeliveryStreakFilterBar
                        value={streakFilter}
                        onChange={setStreakFilter}
                        compact
                    />
                </div>
            )}

            <div
                ref={tableRef}
                className={`bg-[#111118] border border-[#1e1e2e] rounded-lg overflow-hidden flex flex-col transition-all duration-300 w-full ${
                    hasSectorContext ? "min-h-[420px]" : "min-h-[500px]"
                }`}
                style={{
                    height: hasSectorContext || mergedStockVisibility["Deliv Streak"]
                        ? Math.max(
                              Math.min(
                                  data.length * 48 + Math.max(0, flattenedRows.length - data.length) * 42 + 125,
                                  780
                              ),
                              420
                          )
                        : Math.max(Math.min(data.length * 35 + 80, 800), 500),
                }}
            >
                <AgGridReact
                    ref={gridRef}
                    theme={myTheme}
                    rowData={flattenedRows}
                    columnDefs={columnDefs}
                    defaultColDef={defaultColDef}
                    getRowId={(params) =>
                        isThemeSubRow(params.data) ? params.data.__rowId : params.data.ticker
                    }
                    getRowHeight={(params) =>
                        isThemeSubRow(params.data) ? 42 : hasSectorContext || mergedStockVisibility["Deliv Streak"] ? 48 : undefined
                    }
                    getRowStyle={(params) =>
                        isThemeSubRow(params.data)
                            ? {
                                  backgroundColor: "#0b0b13",
                                  borderBottom: params.data._isLastSubRow
                                      ? "1px solid #2b2442"
                                      : "1px solid #161624",
                              }
                            : undefined
                    }
                    isRowSelectable={(node) => !isThemeSubRow(node.data)}
                    postSortRows={postSortRows}
                    suppressCellFocus={true}
                    animateRows={false}
                    domLayout="normal"
                    rowSelection="multiple"
                    suppressRowClickSelection={true}
                    isExternalFilterPresent={isExternalFilterPresent}
                    doesExternalFilterPass={doesExternalFilterPass}
                    onSelectionChanged={onSelectionChanged}
                    onModelUpdated={(params: any) => {
                        countDisplayedParents(params.api);
                    }}
                    onFilterChanged={(params: any) => {
                        countDisplayedParents(params.api);
                    }}
                    onGridReady={(params: any) => {
                        countDisplayedParents(params.api);
                        const storedState = window.localStorage.getItem("agGridState_constituent");
                        if (storedState) {
                            try {
                                const parsed = JSON.parse(storedState);
                                if (Array.isArray(parsed)) {
                                    // Only restore sort state, do NOT override canonical column order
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
                            if (node.data?.ticker && !isThemeSubRow(node.data) && selectedTickers.has(node.data.ticker)) {
                                node.setSelected(true);
                            }
                        });
                    }}
                    onSortChanged={() => {
                        if (gridRef.current?.api) {
                            const state = gridRef.current.api.getColumnState();
                            const sortOnlyState = state
                                .filter((s: any) => s.sort != null)
                                .map((s: any) => ({ colId: s.colId, sort: s.sort, sortIndex: s.sortIndex }));
                            window.localStorage.setItem("agGridState_constituent", JSON.stringify(sortOnlyState));
                        }
                    }}
                />
            </div>
        </div>
    );
}
