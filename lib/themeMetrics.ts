// lib/themeMetrics.ts
// Shared theme analytics, CAGR transforms, breadth/wave augmentation, and ticker-to-theme resolution

import type {
    AllThemesBreadthMap,
    PerformanceRow,
    QuadrantType,
    StockThemeTag,
    ThemeBreadthSummaryMetrics,
    ThemeCategory,
    WatchlistSectorSummary,
} from "@/types";
import { ALL_CONFIGS } from "@/lib/config";
import { GAINER_TIMEFRAMES } from "@/lib/metrics";
import { toCAGR, cleanTicker, resolveActiveSymbol, resolveDataKey } from "@/lib/utils";
import { REGIME_CONFIGS, getUnifiedWaveSignal, type MacroRegimeConfig } from "@/lib/swingTiming";
import type { StockSearchEntry, StockSearchIndex, ThemeWaveContext } from "@/lib/data";

const METRIC_GAINER_TIMEFRAMES = GAINER_TIMEFRAMES;

export const MODEL1 = {
    intercept: -0.30206,
    coef_1w: 0.00726,
    coef_1m: -0.03215,
    coef_interaction: 0.01895,
    coef_200sma: 0.00249,
};

export function computeExpansionOdds(b1w: number, b1m: number, b200sma: number): number {
    const interaction = (b1w * (100 - b1m)) / 100;
    const z =
        MODEL1.intercept +
        MODEL1.coef_1w * b1w +
        MODEL1.coef_1m * b1m +
        MODEL1.coef_interaction * interaction +
        MODEL1.coef_200sma * b200sma;
    const p = 1 / (1 + Math.exp(-z));
    return Number((p * 100).toFixed(1));
}

export function classifyRegimeTS(b1w: number, b1m: number, b200sma: number): MacroRegimeConfig {
    if (b1w >= 70 && b1m <= 35) {
        if (b200sma >= 50) return REGIME_CONFIGS.pullback_thrust;
        if (b200sma < 35) return REGIME_CONFIGS.bear_bounce;
        return REGIME_CONFIGS.early_thrust;
    }
    if (b1w >= 60 && b1m >= 60 && b200sma >= 60) return REGIME_CONFIGS.sustained_bull;
    if (b1w <= 30 && b1m >= 60) return REGIME_CONFIGS.rollover_alert;
    if (b1w <= 25 && b1m <= 25 && b200sma <= 25) return REGIME_CONFIGS.capitulation;
    if (b1w >= 50 && b200sma <= 30) return REGIME_CONFIGS.accumulation;
    return REGIME_CONFIGS.neutral;
}

export function lookupThemeBreadth(
    title: string,
    metrics?: AllThemesBreadthMap | null
): ThemeBreadthSummaryMetrics | null {
    if (!metrics) return null;
    if (metrics[title]) return metrics[title];
    const upper = title.toUpperCase();
    if (metrics[upper]) return metrics[upper];
    if (title.startsWith("Nifty ")) {
        const niftyUpper = "NIFTY " + title.slice(6).toUpperCase();
        if (metrics[niftyUpper]) return metrics[niftyUpper];
    }
    const resolvedTitle = resolveDataKey(title);
    for (const key of Object.keys(metrics)) {
        if (key.toLowerCase() === resolvedTitle) return metrics[key];
    }
    return null;
}

export function getThemePath(category: ThemeCategory | string, id: string): string {
    if (category === "broad-market") return `/broad-market/${id}`;
    if (category === "sectors") return `/sectors/${id}`;
    return `/industries/${id}`;
}

const BROAD_MARKET_PRIORITY: Record<string, number> = {
    market_breadth_smallcap: 1,
    market_breadth_midcap: 2,
    market_breadth_niftynext50: 3,
    market_breadth_nifty50: 4,
    market_breadth_midsmallcap400: 5,
    market_breadth_nifty500: 6,
    market_breadth_ipo: 7,
};

export interface ResolvedTickerThemes {
    primary: StockThemeTag | null;
    /** Additional curated themes (industries/sectors) beyond `primary` */
    secondaryCurated: StockThemeTag[];
    /** All curated themes (industries first, then sectors) */
    curatedThemes: StockThemeTag[];
    /** All matched themes (industries -> sectors -> narrowest broad-market) */
    allThemes: StockThemeTag[];
}

function toStockThemeTag(entry: StockSearchEntry): StockThemeTag {
    const category = (entry.category as ThemeCategory) || "industries";
    return {
        id: entry.id,
        title: entry.title,
        category,
        path: getThemePath(category, entry.id),
    };
}

/**
 * Resolves a ticker's Sector/Theme tags cleanly from stockSearchIndex:
 * Priority: Industry -> Nifty Sector -> Narrowest Broad-Market Index.
 */
export function resolveTickerThemes(
    ticker: string,
    stockSearchIndex?: StockSearchIndex | null
): ResolvedTickerThemes {
    if (!ticker || !stockSearchIndex) {
        return { primary: null, secondaryCurated: [], curatedThemes: [], allThemes: [] };
    }
    const clean = cleanTicker(ticker).toUpperCase();
    const active = resolveActiveSymbol(clean);
    const entries =
        stockSearchIndex[clean] ||
        stockSearchIndex[active] ||
        stockSearchIndex[ticker] ||
        stockSearchIndex[`${clean}.NS`] ||
        [];

    if (!entries || entries.length === 0) {
        return { primary: null, secondaryCurated: [], curatedThemes: [], allThemes: [] };
    }

    // Deduplicate by title while grouping by category
    const seenIds = new Set<string>();
    const industries: StockThemeTag[] = [];
    const sectors: StockThemeTag[] = [];
    const broadMarket: StockThemeTag[] = [];

    for (const raw of entries) {
        if (!raw?.id || seenIds.has(raw.id)) continue;
        seenIds.add(raw.id);
        const tag = toStockThemeTag(raw);
        if (tag.category === "industries") industries.push(tag);
        else if (tag.category === "sectors") sectors.push(tag);
        else broadMarket.push(tag);
    }

    broadMarket.sort(
        (a, b) => (BROAD_MARKET_PRIORITY[a.id] ?? 99) - (BROAD_MARKET_PRIORITY[b.id] ?? 99)
    );

    const curatedThemes = [...industries, ...sectors];
    const allThemes = [...industries, ...sectors, ...broadMarket];
    const primary = allThemes[0] ?? null;
    const secondaryCurated = primary ? curatedThemes.filter((t) => t.id !== primary.id) : [];

    return { primary, secondaryCurated, curatedThemes, allThemes };
}

export function augmentThemeRow(
    row: PerformanceRow,
    breadth: ThemeBreadthSummaryMetrics | null,
    waveCtx?: ThemeWaveContext | null,
    showCagr = false
): Record<string, any> {
    const augmented: Record<string, any> = {
        ...row,
        breadth,
        breadth_totalStocks: breadth?.totalStocks ?? null,
        breadth_pctAbove200Sma: breadth?.pctAbove200Sma ?? null,
        breadth_above200Sma: breadth?.above200Sma ?? null,
        breadth_below200Sma: breadth?.below200Sma ?? null,
        breadth_pctAbove50Sma: breadth?.pctAbove50Sma ?? null,
        breadth_above50Sma: breadth?.above50Sma ?? null,
        breadth_below50Sma: breadth?.below50Sma ?? null,
        breadth_valid50Sma: breadth?.valid50Sma ?? null,
        breadth_avgDelivPct: breadth?.avgDelivPct ?? null,
        breadth_pctDelivStreak3d: breadth?.pctDelivStreak3d ?? null,
    };

    if (breadth) {
        for (const tf of METRIC_GAINER_TIMEFRAMES) {
            const stat = breadth.timeframes?.[tf];
            augmented[`breadth_${tf}_pct`] = stat ? stat.pct : null;
            augmented[`breadth_${tf}_gained`] = stat ? stat.gained : null;
            augmented[`breadth_${tf}_total`] = stat ? stat.total : null;
            augmented[`breadth_${tf}_declined`] = stat ? stat.declined : null;
            augmented[`breadth_${tf}_flat`] = stat ? stat.flat : null;
            augmented[`breadth_${tf}_unlisted`] = stat ? stat.unlisted : null;
        }
    }

    if (showCagr) {
        if (typeof augmented["3 Years"] === "number" && augmented["3 Years"] !== null) {
            augmented["3 Years"] = toCAGR(augmented["3 Years"] as number, 3);
        }
        if (typeof augmented["5 Years"] === "number" && augmented["5 Years"] !== null) {
            augmented["5 Years"] = toCAGR(augmented["5 Years"] as number, 5);
        }
    }

    const g1w = augmented["breadth_1W_pct"];
    const g1m = augmented["breadth_1M_pct"];
    const p200 = augmented["breadth_pctAbove200Sma"] ?? 0;

    if (g1w !== null && g1w !== undefined && g1m !== null && g1m !== undefined) {
        augmented.breadth_velocity = Number((g1w - g1m).toFixed(1));
        augmented.expansion_odds = computeExpansionOdds(g1w, g1m, p200);
        const regObj = classifyRegimeTS(g1w, g1m, p200);
        augmented.regime = regObj.code;
        augmented.forward_guidance = regObj.guidance;
    } else {
        augmented.breadth_velocity = null;
        augmented.expansion_odds = null;
        augmented.regime = "neutral";
        augmented.forward_guidance = REGIME_CONFIGS.neutral.guidance;
    }

    const rrgQuadrant: QuadrantType | undefined = waveCtx?.rrgQuadrant;
    const headingNE = waveCtx?.headingNE;
    const breakouts10d = waveCtx?.breakouts10d ?? 0;

    const unifiedWave = getUnifiedWaveSignal({
        b1w: g1w ?? 0,
        b1d: augmented["breadth_1D_pct"] ?? 0,
        b200: p200,
        b1m: g1m ?? 0,
        regime: augmented.regime,
        rrgQuadrant,
        rrgHeadingNE: headingNE,
        breakouts10d,
    });

    augmented.rrgQuadrant = rrgQuadrant;
    augmented.headingNE = headingNE;
    augmented.breakouts10d = breakouts10d;
    augmented.unified_wave = unifiedWave;
    augmented.wave_code = unifiedWave.code;
    augmented.wave_badge = unifiedWave.badge;

    return augmented;
}

export function applyThemeCagr(
    summary: WatchlistSectorSummary,
    showCagr: boolean
): WatchlistSectorSummary {
    if (!showCagr) return summary;
    return {
        ...summary,
        "3 Years": typeof summary["3 Years"] === "number" ? toCAGR(summary["3 Years"], 3) : summary["3 Years"],
        "5 Years": typeof summary["5 Years"] === "number" ? toCAGR(summary["5 Years"], 5) : summary["5 Years"],
    };
}

export function buildWatchlistSectorSummaryMap(
    performanceRows: PerformanceRow[],
    breadthMetrics: AllThemesBreadthMap,
    waveContext: Record<string, ThemeWaveContext>
): Record<string, WatchlistSectorSummary> {
    const perfByTitle = new Map<string, PerformanceRow>();
    for (const row of performanceRows) {
        if (row["Theme/Index"]) {
            perfByTitle.set(row["Theme/Index"].toLowerCase(), row);
        }
    }

    const out: Record<string, WatchlistSectorSummary> = {};
    for (const cfg of ALL_CONFIGS) {
        const perf =
            perfByTitle.get(cfg.title.toLowerCase()) ??
            perfByTitle.get(resolveDataKey(cfg.title).toLowerCase()) ??
            ({ "Theme/Index": cfg.title } as PerformanceRow);
        const breadth = lookupThemeBreadth(cfg.title, breadthMetrics);
        const waveCtx = waveContext[cfg.title] ?? null;
        const augmented = augmentThemeRow(perf, breadth, waveCtx, false);

        out[cfg.title] = {
            ...augmented,
            "Theme/Index": cfg.title,
            id: cfg.id,
            category: cfg.category,
            path: getThemePath(cfg.category, cfg.id),
            breadth,
            breadth_totalStocks: augmented.breadth_totalStocks ?? null,
            breadth_pctAbove200Sma: augmented.breadth_pctAbove200Sma ?? null,
            breadth_above200Sma: augmented.breadth_above200Sma ?? null,
            breadth_below200Sma: augmented.breadth_below200Sma ?? null,
            breadth_pctAbove50Sma: augmented.breadth_pctAbove50Sma ?? null,
            breadth_above50Sma: augmented.breadth_above50Sma ?? null,
            breadth_below50Sma: augmented.breadth_below50Sma ?? null,
            breadth_valid50Sma: augmented.breadth_valid50Sma ?? null,
            breadth_avgDelivPct: augmented.breadth_avgDelivPct ?? null,
        };
    }
    return out;
}

export interface WatchlistBaseRow {
    ticker: string;
    [key: string]: unknown;
}

export interface ThemeSubRow<T extends WatchlistBaseRow = WatchlistBaseRow> {
    ticker: string;
    __rowId: string;
    _isThemeSubRow: true;
    _parentTicker: string;
    _parentRow: T;
    _subThemeTag: StockThemeTag;
    _subIndex: number;
    _isLastSubRow: boolean;
}

export type WatchlistGridRow<T extends WatchlistBaseRow = WatchlistBaseRow> = T | ThemeSubRow<T>;

/** Type guard distinguishing expanded secondary theme sub-rows from parent stock rows. */
export function isThemeSubRow<T extends WatchlistBaseRow>(
    row: WatchlistGridRow<T> | null | undefined
): row is ThemeSubRow<T> {
    return Boolean(row && (row as ThemeSubRow<T>)._isThemeSubRow === true);
}

/**
 * Inserts expanded curated secondary-theme sub-rows immediately beneath each expanded parent stock row.
 */
export function buildWatchlistGridRows<T extends WatchlistBaseRow>(
    rows: T[],
    expandedTickers: Set<string>,
    resolvedMap: Map<string, { themes: ResolvedTickerThemes }>
): WatchlistGridRow<T>[] {
    if (expandedTickers.size === 0) return rows;
    const out: WatchlistGridRow<T>[] = [];
    for (const row of rows) {
        out.push(row);
        if (!row?.ticker || !expandedTickers.has(row.ticker)) continue;
        const secondary = resolvedMap.get(row.ticker)?.themes.secondaryCurated ?? [];
        const lastIdx = secondary.length - 1;
        for (let idx = 0; idx < secondary.length; idx++) {
            const tag = secondary[idx];
            out.push({
                ticker: row.ticker,
                __rowId: `${row.ticker}::sub::${tag.id}`,
                _isThemeSubRow: true,
                _parentTicker: row.ticker,
                _parentRow: row,
                _subThemeTag: tag,
                _subIndex: idx,
                _isLastSubRow: idx === lastIdx,
            });
        }
    }
    return out;
}
