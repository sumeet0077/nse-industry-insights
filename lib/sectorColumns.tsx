"use client";

import type { ColDef, ValueFormatterParams, CellClassParams } from "ag-grid-community";
import { Info } from "lucide-react";
import type {
    ThemeBreadthSummaryMetrics,
    UnifiedWaveConcept,
    WatchlistSectorSummary,
    QuadrantType,
} from "@/types";
import { GAINER_TIMEFRAMES, formatMetricReturn, getMetricColor, type GainerTimeframe } from "@/lib/metrics";
import { QUADRANT_COLORS } from "@/lib/config";
import { getEmpiricalStats, getUnifiedWaveLabel, getUnifiedWaveSignal, REGIME_CONFIGS, stripLeadingEmoji } from "@/lib/swingTiming";

export type SectorColumnGroup =
    | "Breadth & Context"
    | "Wave & Forecaster"
    | "Volume & Delivery"
    | "Returns"
    | "Relative Strength"
    | "Gainers Participation";

export interface SectorColumnDef {
    key: string;
    label: string;
    header: string;
    group: SectorColumnGroup;
    defaultVisible: boolean;
}

const TIMEFRAME_TO_METRIC_KEY: Record<GainerTimeframe, string> = {
    "1D": "1 Day",
    "1W": "1 Week",
    "1M": "1 Month",
    "3M": "3 Months",
    "6M": "6 Months",
    YTD: "YTD",
    "1Y": "1 Year",
};

const RETURN_DEFS: Array<{ key: string; perfKey: string; label: string; defaultVisible?: boolean }> = [
    { key: "sec_1D", perfKey: "1 Day", label: "1 Day", defaultVisible: true },
    { key: "sec_1W", perfKey: "1 Week", label: "1 Week", defaultVisible: true },
    { key: "sec_1M", perfKey: "1 Month", label: "1 Month" },
    { key: "sec_3M", perfKey: "3 Months", label: "3 Months" },
    { key: "sec_6M", perfKey: "6 Months", label: "6 Months" },
    { key: "sec_YTD", perfKey: "YTD", label: "YTD" },
    { key: "sec_1Y", perfKey: "1 Year", label: "1 Year" },
    { key: "sec_3Y", perfKey: "3 Years", label: "3 Years" },
    { key: "sec_5Y", perfKey: "5 Years", label: "5 Years" },
];

const RS_DEFS: Array<{ key: string; perfKey: string; label: string; defaultVisible?: boolean }> = [
    { key: "sec_RS5D", perfKey: "RS (5D)", label: "RS (5D)" },
    { key: "sec_RS10D", perfKey: "RS (10D)", label: "RS (10D)" },
    { key: "sec_RS20D", perfKey: "RS (20D)", label: "RS (20D)" },
    { key: "sec_RS50D", perfKey: "RS (50D)", label: "RS (50D)" },
    { key: "sec_RSRating", perfKey: "RS Rating", label: "RS Rating", defaultVisible: true },
];

export const SECTOR_COLUMN_DEFS: SectorColumnDef[] = [
    // Breadth & Context
    {
        key: "sec_category",
        label: "Category",
        header: "Sec Type",
        group: "Breadth & Context",
        defaultVisible: false,
    },
    {
        key: "sec_totalStocks",
        label: "Total Stocks",
        header: "Sec Total",
        group: "Breadth & Context",
        defaultVisible: false,
    },
    {
        key: "sec_pctAbove200Sma",
        label: "> 200 SMA %",
        header: "Sec >200 SMA",
        group: "Breadth & Context",
        defaultVisible: true,
    },
    {
        key: "sec_pctAbove50Sma",
        label: "> 50 SMA %",
        header: "Sec >50 SMA",
        group: "Breadth & Context",
        defaultVisible: true,
    },
    {
        key: "sec_rrgQuadrant",
        label: "RRG Quadrant",
        header: "Sec RRG",
        group: "Breadth & Context",
        defaultVisible: false,
    },
    {
        key: "sec_breakouts10d",
        label: "10D 52W Breakouts",
        header: "Sec 10D 52W",
        group: "Breadth & Context",
        defaultVisible: false,
    },
    // Wave & Forecaster
    {
        key: "sec_wave",
        label: "Wave Signal (T+1)",
        header: "Sec Wave (T+1)",
        group: "Wave & Forecaster",
        defaultVisible: true,
    },
    {
        key: "sec_edge_odds",
        label: "Edge & Odds (5D)",
        header: "Sec Edge",
        group: "Wave & Forecaster",
        defaultVisible: false,
    },
    {
        key: "sec_velocity",
        label: "Breadth Velocity",
        header: "Sec Velocity",
        group: "Wave & Forecaster",
        defaultVisible: false,
    },
    {
        key: "sec_regime",
        label: "Breadth Regime",
        header: "Sec Regime",
        group: "Wave & Forecaster",
        defaultVisible: false,
    },
    {
        key: "sec_stop",
        label: "Suggested Stop (5D)",
        header: "Sec Stop",
        group: "Wave & Forecaster",
        defaultVisible: false,
    },
    // Volume & Delivery
    {
        key: "sec_avgDelivPct",
        label: "Avg Deliv %",
        header: "Sec Avg Deliv%",
        group: "Volume & Delivery",
        defaultVisible: true,
    },
    {
        key: "sec_pctDelivStreak3d",
        label: "3D+ Deliv %",
        header: "Sec 3D+ Deliv%",
        group: "Volume & Delivery",
        defaultVisible: false,
    },
    // Returns
    ...RETURN_DEFS.map((d) => ({
        key: d.key,
        label: d.label,
        header: `Sec ${d.label}`,
        group: "Returns" as SectorColumnGroup,
        defaultVisible: Boolean(d.defaultVisible),
    })),
    // Relative Strength
    ...RS_DEFS.map((d) => ({
        key: d.key,
        label: d.label,
        header: `Sec ${d.label}`,
        group: "Relative Strength" as SectorColumnGroup,
        defaultVisible: Boolean(d.defaultVisible),
    })),
    // Gainers Participation
    ...GAINER_TIMEFRAMES.map((tf) => ({
        key: `sec_g${tf}`,
        label: `${tf} Gainers`,
        header: `Sec ${tf} Gain%`,
        group: "Gainers Participation" as SectorColumnGroup,
        defaultVisible: false,
    })),
];

export function buildInitialSectorColumnState(): Record<string, boolean> {
    const state: Record<string, boolean> = {};
    for (const def of SECTOR_COLUMN_DEFS) {
        state[def.key] = def.defaultVisible;
    }
    return state;
}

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
    textFormatter: (from: string) => (from ? stripLeadingEmoji(from).toLowerCase().trim() : ""),
};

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

function breadthColorClass(params: CellClassParams): string {
    if (params.value === null || params.value === undefined) return "text-gray-500";
    const v = Number(params.value);
    if (isNaN(v)) return "text-gray-500";
    if (v >= 60) return "text-emerald-400 font-medium";
    if (v >= 45) return "text-cyan-300 font-medium";
    return "text-red-400 font-medium";
}

function getQuadrantBadgeStyle(quadrant?: QuadrantType) {
    const color = quadrant ? QUADRANT_COLORS[quadrant] : "slate";
    switch (color) {
        case "emerald":
            return "bg-emerald-500/15 text-emerald-300 border-emerald-500/35";
        case "yellow":
            return "bg-amber-500/15 text-amber-300 border-amber-500/35";
        case "red":
            return "bg-red-500/15 text-red-300 border-red-500/35";
        case "blue":
            return "bg-blue-500/15 text-blue-300 border-blue-500/35";
        default:
            return "bg-slate-800/80 text-slate-400 border-slate-700";
    }
}

export function categoryBadgeMeta(category?: string): { label: string; classes: string } {
    switch (category) {
        case "industries":
            return { label: "Industry", classes: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" };
        case "sectors":
            return { label: "Sector", classes: "bg-purple-500/15 text-purple-300 border-purple-500/30" };
        case "broad-market":
            return { label: "Broad", classes: "bg-blue-500/15 text-blue-300 border-blue-500/30" };
        default:
            return { label: "—", classes: "bg-slate-800/80 text-slate-400 border-slate-700" };
    }
}

export interface BuildSectorColDefsOptions {
    visibleColumns: Record<string, boolean>;
    showCagr?: boolean;
    getSectorSummary: (row: any) => WatchlistSectorSummary | null;
    onSelectWaveConcept?: (conceptCode: string) => void;
}

export function buildSectorColDefs({
    visibleColumns,
    showCagr = false,
    getSectorSummary,
    onSelectWaveConcept,
}: BuildSectorColDefsOptions): ColDef[] {
    const cols: ColDef[] = [];

    for (const def of SECTOR_COLUMN_DEFS) {
        const isVisible = visibleColumns[def.key] ?? def.defaultVisible;
        const headerNameBase = def.header;

        if (def.key === "sec_category") {
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 120,
                minWidth: 108,
                sortable: true,
                filter: "agTextColumnFilter",
                filterParams: textFilterParams,
                valueGetter: (params) => {
                    const cat = getSectorSummary(params.data)?.category;
                    return cat ? categoryBadgeMeta(cat).label : null;
                },
                cellRenderer: (params: { value: string | null; data: any }) => {
                    const cat = getSectorSummary(params.data)?.category;
                    if (!cat) return <span className="text-gray-500">—</span>;
                    const meta = categoryBadgeMeta(cat);
                    return (
                        <div className="flex items-center h-full">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${meta.classes}`}>
                                {meta.label}
                            </span>
                        </div>
                    );
                },
            });
            continue;
        }

        if (def.key === "sec_totalStocks") {
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 118,
                minWidth: 105,
                sortable: true,
                filter: "agNumberColumnFilter",
                filterParams: numberFilterParams,
                valueGetter: (params) => getSectorSummary(params.data)?.breadth_totalStocks ?? null,
                cellRenderer: (params: { value: number | null }) => {
                    if (params.value === null || params.value === undefined) return <span className="text-gray-500">—</span>;
                    return (
                        <div className="flex items-center justify-center h-full">
                            <span className="px-2 py-0.5 rounded bg-slate-800/80 border border-slate-700/60 text-xs text-slate-200 font-mono">
                                {params.value}
                            </span>
                        </div>
                    );
                },
            });
            continue;
        }

        if (def.key === "sec_pctAbove200Sma" || def.key === "sec_pctAbove50Sma") {
            const is50 = def.key === "sec_pctAbove50Sma";
            const period = is50 ? 50 : 200;
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 158,
                minWidth: 142,
                sortable: true,
                filter: "agNumberColumnFilter",
                filterParams: numberFilterParams,
                cellClass: breadthColorClass,
                valueGetter: (params) => {
                    const sec = getSectorSummary(params.data);
                    return is50 ? sec?.breadth_pctAbove50Sma ?? null : sec?.breadth_pctAbove200Sma ?? null;
                },
                headerTooltip: `% and count of constituents trading above ${period} SMA in the mapped Sector/Theme`,
                cellRenderer: (params: any) => {
                    const sec = getSectorSummary(params.data);
                    const b: ThemeBreadthSummaryMetrics | null | undefined = sec?.breadth;
                    const pct = is50 ? b?.pctAbove50Sma : b?.pctAbove200Sma;
                    if (!b || pct === null || pct === undefined) {
                        return <span className="text-gray-500">—</span>;
                    }
                    const above = is50 ? b.above50Sma ?? 0 : b.above200Sma;
                    const total = is50 ? b.valid50Sma ?? b.totalStocks : b.totalStocks;
                    return (
                        <div
                            className="flex flex-col items-center justify-center h-full py-0.5 leading-none text-center"
                            title={`${sec?.["Theme/Index"]}: ${above}/${total} (${pct.toFixed(1)}%) above ${period} SMA`}
                        >
                            <span className="text-[12px] font-semibold tracking-tight">{pct.toFixed(1)}%</span>
                            <span className="text-[10px] text-slate-400 font-normal mt-0.5">
                                {above}/{total}
                            </span>
                        </div>
                    );
                },
            });
            continue;
        }

        if (def.key === "sec_rrgQuadrant") {
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 130,
                minWidth: 115,
                sortable: true,
                filter: "agTextColumnFilter",
                filterParams: textFilterParams,
                valueGetter: (params) => getSectorSummary(params.data)?.rrgQuadrant ?? null,
                cellRenderer: (params: any) => {
                    const sec = getSectorSummary(params.data);
                    if (!sec?.rrgQuadrant) return <span className="text-gray-500">—</span>;
                    return (
                        <div className="flex items-center h-full">
                            <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border inline-flex items-center gap-1 ${getQuadrantBadgeStyle(sec.rrgQuadrant)}`}>
                                <span>{sec.rrgQuadrant}</span>
                                {sec.headingNE && <span title="Heading North-East (improving momentum & RS)">↗</span>}
                            </span>
                        </div>
                    );
                },
            });
            continue;
        }

        if (def.key === "sec_breakouts10d") {
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 140,
                minWidth: 125,
                sortable: true,
                filter: "agNumberColumnFilter",
                filterParams: numberFilterParams,
                valueGetter: (params) => getSectorSummary(params.data)?.breakouts10d ?? null,
                headerTooltip: "Stocks in this Sector/Theme hitting a 52-week high over the last 10 sessions",
                cellRenderer: (params: { value: number | null }) => {
                    if (params.value === null || params.value === undefined) return <span className="text-gray-500">—</span>;
                    return (
                        <div className="flex items-center justify-center h-full">
                            <span className={`px-2 py-0.5 rounded text-xs font-mono border ${params.value > 0 ? "bg-amber-500/10 text-amber-300 border-amber-500/30" : "bg-slate-800/70 text-slate-400 border-slate-700/60"}`}>
                                {params.value}
                            </span>
                        </div>
                    );
                },
            });
            continue;
        }

        if (def.key === "sec_avgDelivPct") {
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 162,
                minWidth: 146,
                sortable: true,
                filter: "agNumberColumnFilter",
                filterParams: numberFilterParams,
                valueGetter: (params) => getSectorSummary(params.data)?.breadth_avgDelivPct ?? null,
                headerTooltip: "Equal-weighted average Delivery % across active constituents in the mapped Sector/Theme",
                cellRenderer: (params: any) => {
                    const sec = getSectorSummary(params.data);
                    const b: ThemeBreadthSummaryMetrics | null | undefined = sec?.breadth;
                    const pct = sec?.breadth_avgDelivPct ?? b?.avgDelivPct;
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
                    return (
                        <div
                            className="flex flex-col items-center justify-center h-full py-0.5 leading-none text-center"
                            title={`${sec?.["Theme/Index"]}: Avg Delivery ${v.toFixed(1)}% (${valid}/${total} stocks)`}
                        >
                            <span className={`text-[12px] font-semibold font-mono tracking-tight ${color}`}>
                                {v.toFixed(1)}%
                            </span>
                            {total > 0 && (
                                <span className="text-[10px] text-slate-400 font-normal mt-0.5">
                                    {valid}/{total}
                                </span>
                            )}
                        </div>
                    );
                },
            });
            continue;
        }

        if (def.key === "sec_pctDelivStreak3d") {
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 165,
                minWidth: 148,
                sortable: true,
                filter: "agNumberColumnFilter",
                filterParams: numberFilterParams,
                valueGetter: (params) =>
                    getSectorSummary(params.data)?.breadth_pctDelivStreak3d ??
                    getSectorSummary(params.data)?.breadth?.pctDelivStreak3d ??
                    null,
                headerTooltip: "% of active non-T2T constituents in the mapped Sector/Theme with ≥ 3D consecutive Delivery % ≥ 60%",
                cellRenderer: (params: any) => {
                    const sec = getSectorSummary(params.data);
                    const b: ThemeBreadthSummaryMetrics | null | undefined = sec?.breadth;
                    const pct = sec?.breadth_pctDelivStreak3d ?? b?.pctDelivStreak3d;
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
                    return (
                        <div
                            className="flex flex-col items-center justify-center h-full py-0.5 leading-none text-center"
                            title={`${sec?.["Theme/Index"]}: 3D+ Delivery ≥60%: ${v.toFixed(1)}% (${cnt}/${valid} stocks)${volCnt > 0 ? `\nVol Confirmed (≥1.2×): ${volCnt}` : ""}`}
                        >
                            <span className={`text-[12px] font-semibold font-mono tracking-tight ${color}`}>
                                {v.toFixed(1)}%
                            </span>
                            {valid > 0 && (
                                <span className="text-[10px] text-slate-400 font-normal mt-0.5">
                                    {cnt}/{valid}
                                    {volCnt > 0 ? ` · ${volCnt}🔥` : ""}
                                </span>
                            )}
                        </div>
                    );
                },
            });
            continue;
        }

        if (def.key === "sec_wave") {
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 215,
                minWidth: 185,
                sortable: true,
                filter: "agTextColumnFilter",
                filterParams: textFilterParams,
                valueGetter: (params) => {
                    const sec = getSectorSummary(params.data);
                    if (!sec) return null;
                    const wave: UnifiedWaveConcept =
                        sec.unified_wave ||
                        getUnifiedWaveSignal({
                            b1w: Number(sec.breadth_1W_pct ?? 0),
                            b1d: Number(sec.breadth_1D_pct ?? 0),
                            b200: Number(sec.breadth_pctAbove200Sma ?? 0),
                            b1m: Number(sec.breadth_1M_pct ?? 0),
                            regime: sec.regime ?? undefined,
                        });
                    return getUnifiedWaveLabel(wave);
                },
                headerTooltip: "Synthesized RRG + Breadth + 52W Breakout Wave Signal (T+1)",
                cellRenderer: (params: any) => {
                    const sec = getSectorSummary(params.data);
                    if (!sec) return <span className="text-gray-500">—</span>;
                    const wave: UnifiedWaveConcept =
                        sec.unified_wave ||
                        getUnifiedWaveSignal({
                            b1w: Number(sec.breadth_1W_pct ?? 0),
                            b1d: Number(sec.breadth_1D_pct ?? 0),
                            b200: Number(sec.breadth_pctAbove200Sma ?? 0),
                            b1m: Number(sec.breadth_1M_pct ?? 0),
                            regime: sec.regime ?? undefined,
                        });
                    if (onSelectWaveConcept) {
                        return (
                            <div className="flex items-center h-full">
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onSelectWaveConcept(wave.code);
                                    }}
                                    className={`px-2 py-0.5 rounded text-[11px] font-semibold border inline-flex items-center gap-1 hover:brightness-110 transition-all ${wave.bgClass} ${wave.textClass} ${wave.borderClass}`}
                                    title={`${wave.name}: ${wave.shortAction} (Click to inspect logic)`}
                                >
                                    <span>{wave.badge}</span>
                                    <Info size={10} className="opacity-70 shrink-0" />
                                </button>
                            </div>
                        );
                    }
                    return (
                        <div className="flex items-center h-full">
                            <span
                                className={`px-2 py-0.5 rounded text-[11px] font-semibold border inline-flex items-center gap-1 ${wave.bgClass} ${wave.textClass} ${wave.borderClass}`}
                                title={`${wave.name}: ${wave.shortAction}`}
                            >
                                <span>{wave.badge}</span>
                            </span>
                        </div>
                    );
                },
            });
            continue;
        }

        if (def.key === "sec_edge_odds") {
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 138,
                minWidth: 122,
                sortable: true,
                filter: "agNumberColumnFilter",
                filterParams: numberFilterParams,
                valueGetter: (params) => {
                    const sec = getSectorSummary(params.data);
                    if (!sec) return null;
                    if (sec.unified_wave?.edgePct) return sec.unified_wave.edgePct;
                    return Math.round(getEmpiricalStats(sec.regime || "neutral", "5D").winRate);
                },
                cellRenderer: (params: any) => {
                    const sec = getSectorSummary(params.data);
                    if (!sec) return <span className="text-gray-500">—</span>;
                    const stats = getEmpiricalStats(sec.regime || "neutral", "5D");
                    const edgePct = sec.unified_wave?.edgePct ?? Math.round(stats.winRate);
                    const edgeLabel = sec.unified_wave?.edgeLabel ?? `${edgePct}% Edge`;
                    let pillColor = "bg-slate-900 border-slate-700 text-slate-300";
                    if (edgePct >= 70) pillColor = "bg-emerald-950/80 border-emerald-600/80 text-emerald-300 font-bold";
                    else if (edgePct >= 60) pillColor = "bg-cyan-950/80 border-cyan-600/80 text-cyan-300 font-semibold";
                    else if (edgePct < 50) pillColor = "bg-red-950/60 border-red-800/70 text-red-400 font-semibold";
                    return (
                        <div className="flex items-center justify-center h-full" title={`5D Win Rate: ${stats.winRate.toFixed(1)}% | PF: ${stats.profitFactor.toFixed(2)}`}>
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-mono border ${pillColor}`}>
                                {edgeLabel}
                            </span>
                        </div>
                    );
                },
            });
            continue;
        }

        if (def.key === "sec_velocity") {
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 150,
                minWidth: 135,
                sortable: true,
                filter: "agNumberColumnFilter",
                filterParams: numberFilterParams,
                valueGetter: (params) => getSectorSummary(params.data)?.breadth_velocity ?? null,
                valueFormatter: (params) => {
                    if (params.value === null || params.value === undefined) return "—";
                    const v = Number(params.value);
                    return `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;
                },
                cellClass: returnCellClass,
                headerTooltip: "1-Week % Gainers minus 1-Month % Gainers (Breadth Acceleration)",
            });
            continue;
        }

        if (def.key === "sec_regime") {
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 175,
                minWidth: 150,
                sortable: true,
                filter: "agTextColumnFilter",
                filterParams: textFilterParams,
                valueGetter: (params) => {
                    const sec = getSectorSummary(params.data);
                    if (!sec) return null;
                    const reg = REGIME_CONFIGS[sec.regime || "neutral"] || REGIME_CONFIGS.neutral;
                    return stripLeadingEmoji(reg.badge);
                },
                cellRenderer: (params: any) => {
                    const sec = getSectorSummary(params.data);
                    if (!sec) return <span className="text-gray-500">—</span>;
                    const reg = REGIME_CONFIGS[sec.regime || "neutral"] || REGIME_CONFIGS.neutral;
                    return (
                        <div className="flex items-center h-full" title={reg.guidance}>
                            <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${reg.bgClass} ${reg.textClass} ${reg.borderClass}`}>
                                {reg.badge}
                            </span>
                        </div>
                    );
                },
            });
            continue;
        }

        if (def.key === "sec_stop") {
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 155,
                minWidth: 140,
                sortable: true,
                filter: "agNumberColumnFilter",
                filterParams: numberFilterParams,
                valueGetter: (params) => {
                    const sec = getSectorSummary(params.data);
                    if (!sec) return null;
                    if (sec.unified_wave?.code === "avoid_bear_trap" || (sec.breadth_pctAbove200Sma ?? 0) < 35) return null;
                    return getEmpiricalStats(sec.regime || "neutral", "5D").suggestedStop;
                },
                cellRenderer: (params: any) => {
                    const sec = getSectorSummary(params.data);
                    if (!sec || sec.unified_wave?.code === "avoid_bear_trap" || (sec.breadth_pctAbove200Sma ?? 0) < 35) {
                        return <span className="text-gray-500 font-mono text-xs">—</span>;
                    }
                    const stats = getEmpiricalStats(sec.regime || "neutral", "5D");
                    const rawStop = sec.unified_wave?.suggestedStop ?? `${stats.suggestedStop.toFixed(1)}% (${stats.medMae.toFixed(1)}% noise)`;
                    const cleanStop = rawStop.startsWith("Stop: ") ? rawStop.slice(6) : rawStop;
                    return (
                        <div className="flex items-center justify-center h-full">
                            <span className="px-2 py-0.5 rounded bg-slate-900/90 border border-slate-800 text-[11px] font-mono text-slate-300">
                                Stop: <strong className="text-amber-400">{cleanStop}</strong>
                            </span>
                        </div>
                    );
                },
            });
            continue;
        }

        if (def.key === "sec_RSRating") {
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 155,
                minWidth: 140,
                sortable: true,
                filter: "agNumberColumnFilter",
                filterParams: numberFilterParams,
                valueGetter: (params) => {
                    const sec = getSectorSummary(params.data);
                    return sec?.["RS Rating"] ?? sec?.["IBD RS Rating"] ?? null;
                },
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
            });
            continue;
        }

        // Gainers columns
        if (def.key.startsWith("sec_g")) {
            const tf = def.key.slice(5) as GainerTimeframe;
            cols.push({
                headerName: headerNameBase,
                colId: def.key,
                hide: !isVisible,
                width: 152,
                minWidth: 136,
                sortable: true,
                filter: "agNumberColumnFilter",
                filterParams: numberFilterParams,
                cellClass: breadthColorClass,
                valueGetter: (params) => {
                    const sec = getSectorSummary(params.data);
                    return sec?.[`breadth_${tf}_pct`] ?? sec?.breadth?.timeframes?.[tf]?.pct ?? null;
                },
                headerTooltip: `% and count of ${TIMEFRAME_TO_METRIC_KEY[tf]} constituent gainers in the Sector/Theme`,
                cellRenderer: (params: any) => {
                    const stat = getSectorSummary(params.data)?.breadth?.timeframes?.[tf];
                    if (!stat || stat.total === 0) return <span className="text-gray-500">—</span>;
                    return (
                        <div className="flex flex-col items-center justify-center h-full py-0.5 leading-none text-center">
                            <span className="text-[12px] font-semibold tracking-tight">{stat.pct.toFixed(1)}%</span>
                            <span className="text-[10px] text-slate-400 font-normal mt-0.5">
                                {stat.gained}/{stat.total}
                            </span>
                        </div>
                    );
                },
            });
            continue;
        }

        // Standard Returns & RS (5D..50D)
        const metricMeta =
            RETURN_DEFS.find((d) => d.key === def.key) ?? RS_DEFS.find((d) => d.key === def.key);
        if (metricMeta) {
            const isCagrCol = metricMeta.perfKey === "3 Years" || metricMeta.perfKey === "5 Years";
            const headerLabel = isCagrCol && showCagr ? `${headerNameBase} (CAGR)` : headerNameBase;
            const colWidth = headerLabel.length >= 13 ? 160 : headerLabel.length >= 10 ? 148 : 134;
            cols.push({
                headerName: headerLabel,
                colId: def.key,
                hide: !isVisible,
                width: colWidth,
                minWidth: 122,
                sortable: true,
                filter: "agNumberColumnFilter",
                filterParams: numberFilterParams,
                valueGetter: (params) => {
                    const sec = getSectorSummary(params.data) as Record<string, unknown> | null;
                    const val = sec?.[metricMeta.perfKey];
                    if (val === null || val === undefined || val === "") return null;
                    const num = Number(val);
                    return isNaN(num) ? null : num;
                },
                valueFormatter: returnFormatter,
                cellClass: returnCellClass,
            });
        }
    }

    return cols;
}
