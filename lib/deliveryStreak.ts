import type { DelivHistEntry } from "@/types";

export const DELIV_THRESHOLD_PRESETS = [50, 55, 60, 65] as const;
export const DEFAULT_DELIV_THRESHOLD = 60;
export const DEFAULT_DELIV_HIST_CAP = 10;
export const DELIVERY_VOL_CONFIRMED_MIN = 1.2;
export const DELIVERY_VOL_DRY_MAX = 0.7;

export const DELIV_STREAK_LENGTH_CHIPS = [
    { key: 0, label: "All" },
    { key: 2, label: "2D+" },
    { key: 3, label: "3D+" },
    { key: 4, label: "4D+" },
    { key: 5, label: "5D+" },
] as const;

export type DeliveryStreakQualityTier = "confirmed" | "dry" | "neutral";

export interface DeliveryStreakFilterConfig {
    minStreak: number;          // 0 = All, 2 = 2D+, 3 = 3D+, 4 = 4D+, 5 = 5D+
    threshold: number;          // Daily deliv_pct floor (default 60)
    volConfirmedOnly: boolean;  // Require latest vol_surge >= 1.2x SMA20
    risingOnly: boolean;        // Require strictly increasing deliv_pct across required streak
}

export const DEFAULT_DELIVERY_STREAK_FILTER: DeliveryStreakFilterConfig = {
    minStreak: 0,
    threshold: DEFAULT_DELIV_THRESHOLD,
    volConfirmedOnly: false,
    risingOnly: false,
};

export interface DeliveryStreakDayDetail {
    date: string;
    shortDate: string;
    delivPct: number;
    volSurge: number | null;
    deltaPp: number | null;
}

export interface DeliveryStreakState {
    streak: number | null;
    cappedByHist: boolean;
    risingStreak: number;
    isFullStreakRising: boolean;
    latestDelivPct: number | null;
    latestVolSurge: number | null;
    latestDelivSurge: number | null;
    qualityTier: DeliveryStreakQualityTier;
    days: DeliveryStreakDayDetail[];
    inlineSequence: string;
    badgeLabel: string;
    netDeltaPp: number | null;
}

const SHORT_MONTHS = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export function formatShortTradeDate(isoDate: string): string {
    const clean = String(isoDate || "").slice(0, 10);
    const parts = clean.split("-");
    if (parts.length !== 3) return clean;
    const monthIdx = Number(parts[1]) - 1;
    const dayNum = Number(parts[2]);
    if (monthIdx < 0 || monthIdx > 11 || !Number.isFinite(dayNum)) return clean;
    return `${dayNum} ${SHORT_MONTHS[monthIdx]}`;
}

function buildInlineSequence(days: DeliveryStreakDayDetail[]): string {
    if (days.length < 2) return "";
    const rounded = days.map((d) => Math.round(d.delivPct));
    if (rounded.length <= 4) {
        return `${rounded.join("→")}%`;
    }
    const tail = rounded.slice(-2).join("→");
    return `${rounded[0]}→…→${tail}%`;
}

export interface ComputeDeliveryStreakInput {
    delivHist?: DelivHistEntry[] | null;
    delivPct?: number | null;
    fallbackStreak?: number | null;
    volSurge?: number | null;
    delivSurge?: number | null;
    threshold?: number;
}

/**
 * Computes live delivery streak state for a stock given its trailing [date, deliv_pct, vol_surge]
 * history and any user-selected delivery % threshold.
 */
export function computeDeliveryStreakState({
    delivHist,
    delivPct = null,
    fallbackStreak = null,
    volSurge = null,
    delivSurge = null,
    threshold = DEFAULT_DELIV_THRESHOLD,
}: ComputeDeliveryStreakInput): DeliveryStreakState {
    const effThreshold = Number.isFinite(threshold) ? Math.max(0, Math.min(100, threshold)) : DEFAULT_DELIV_THRESHOLD;
    const hist = Array.isArray(delivHist) && delivHist.length > 0 ? delivHist : null;

    if (!hist) {
        const dp = typeof delivPct === "number" && Number.isFinite(delivPct) ? delivPct : null;
        if (dp === null) {
            return {
                streak: null,
                cappedByHist: false,
                risingStreak: 0,
                isFullStreakRising: false,
                latestDelivPct: null,
                latestVolSurge: volSurge ?? null,
                latestDelivSurge: delivSurge ?? null,
                qualityTier: "neutral",
                days: [],
                inlineSequence: "",
                badgeLabel: "",
                netDeltaPp: null,
            };
        }
        const computedFallback =
            effThreshold === DEFAULT_DELIV_THRESHOLD && typeof fallbackStreak === "number" && Number.isFinite(fallbackStreak)
                ? fallbackStreak
                : dp >= effThreshold
                ? 1
                : 0;
        const qualityTier: DeliveryStreakQualityTier =
            computedFallback >= 2 && volSurge != null && volSurge >= DELIVERY_VOL_CONFIRMED_MIN
                ? "confirmed"
                : computedFallback >= 2 && volSurge != null && volSurge < DELIVERY_VOL_DRY_MAX
                ? "dry"
                : "neutral";
        return {
            streak: computedFallback,
            cappedByHist: false,
            risingStreak: computedFallback === 1 ? 1 : 0,
            isFullStreakRising: false,
            latestDelivPct: dp,
            latestVolSurge: volSurge ?? null,
            latestDelivSurge: delivSurge ?? null,
            qualityTier,
            days: [],
            inlineSequence: "",
            badgeLabel: computedFallback >= 2 ? `${computedFallback}D` : "",
            netDeltaPp: null,
        };
    }

    // Count trailing consecutive sessions >= effThreshold
    let histStreak = 0;
    for (let i = hist.length - 1; i >= 0; i--) {
        const dp = hist[i]?.[1];
        if (typeof dp !== "number" || !Number.isFinite(dp) || dp < effThreshold) {
            break;
        }
        histStreak++;
    }

    const latestEntry = hist[hist.length - 1];
    const latestDp = typeof latestEntry?.[1] === "number" ? latestEntry[1] : delivPct ?? null;
    const latestVs =
        typeof latestEntry?.[2] === "number" && Number.isFinite(latestEntry[2])
            ? latestEntry[2]
            : volSurge ?? null;

    // Count trailing strictly ascending steps ending today where every session is >= effThreshold
    let risingStreak = 0;
    if (histStreak >= 1) {
        risingStreak = 1;
        for (let i = hist.length - 1; i > hist.length - histStreak; i--) {
            const curr = hist[i][1];
            const prev = hist[i - 1][1];
            if (prev < curr) {
                risingStreak++;
            } else {
                break;
            }
        }
    }

    const hitHistCap = histStreak === hist.length && hist.length >= DEFAULT_DELIV_HIST_CAP;
    const hasExactServerCount =
        effThreshold === DEFAULT_DELIV_THRESHOLD &&
        typeof fallbackStreak === "number" &&
        Number.isFinite(fallbackStreak) &&
        fallbackStreak > hist.length;

    const streak = hasExactServerCount ? fallbackStreak! : histStreak;
    const cappedByHist = hitHistCap && !hasExactServerCount;

    const sliceStart = Math.max(0, hist.length - histStreak);
    const qualifyingSlice = histStreak > 0 ? hist.slice(sliceStart) : [];
    const days: DeliveryStreakDayDetail[] = qualifyingSlice.map((entry, idx) => {
        const prev = idx > 0 ? qualifyingSlice[idx - 1][1] : null;
        return {
            date: entry[0],
            shortDate: formatShortTradeDate(entry[0]),
            delivPct: entry[1],
            volSurge: entry[2] ?? null,
            deltaPp: prev != null ? Number((entry[1] - prev).toFixed(1)) : null,
        };
    });

    const qualityTier: DeliveryStreakQualityTier =
        streak >= 2 && latestVs != null && latestVs >= DELIVERY_VOL_CONFIRMED_MIN
            ? "confirmed"
            : streak >= 2 && latestVs != null && latestVs < DELIVERY_VOL_DRY_MAX
            ? "dry"
            : "neutral";

    const isFullStreakRising = histStreak >= 2 && risingStreak === histStreak;
    const netDeltaPp =
        days.length >= 2 ? Number((days[days.length - 1].delivPct - days[0].delivPct).toFixed(1)) : null;

    return {
        streak,
        cappedByHist,
        risingStreak,
        isFullStreakRising,
        latestDelivPct: latestDp,
        latestVolSurge: latestVs,
        latestDelivSurge: delivSurge ?? null,
        qualityTier,
        days,
        inlineSequence: buildInlineSequence(days),
        badgeLabel: streak >= 2 ? (cappedByHist ? `${streak}D+` : `${streak}D`) : "",
        netDeltaPp,
    };
}

/**
 * Unified row predicate for Delivery Streak filtering across ConstituentTable,
 * StocksMasterClient, and Recurrence52WScanner.
 */
export function matchesDeliveryStreakFilters(
    state: DeliveryStreakState,
    filters: Pick<DeliveryStreakFilterConfig, "minStreak" | "volConfirmedOnly" | "risingOnly">
): boolean {
    const { minStreak, volConfirmedOnly, risingOnly } = filters;
    if (minStreak <= 0 && !volConfirmedOnly && !risingOnly) {
        return true;
    }
    const requiredDays = Math.max(2, minStreak);
    if (state.streak === null || state.streak < requiredDays) {
        return false;
    }
    if (volConfirmedOnly && state.qualityTier !== "confirmed") {
        return false;
    }
    if (risingOnly && state.risingStreak < requiredDays) {
        return false;
    }
    return true;
}

export function isDeliveryFilterActive(filters: DeliveryStreakFilterConfig): boolean {
    return (
        filters.minStreak > 0 ||
        filters.volConfirmedOnly ||
        filters.risingOnly ||
        filters.threshold !== DEFAULT_DELIV_THRESHOLD
    );
}
