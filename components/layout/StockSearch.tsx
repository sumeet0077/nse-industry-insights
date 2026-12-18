// components/layout/StockSearch.tsx
"use client";

import { useState, useEffect, useRef, useMemo, useCallback, useId } from "react";
import { useRouter } from "next/navigation";
import {
    Search,
    X,
    ArrowRight,
    Command,
    BarChart3,
    TrendingUp,
    Factory,
    LayoutGrid,
} from "lucide-react";
import { BROAD_MARKET, SECTORS, INDUSTRIES } from "@/lib/config";
import { getTickerLabel } from "@/lib/utils";

interface ThemeEntry {
    id: string;
    title: string;
    category: string;
}

type StockSearchIndex = Record<string, ThemeEntry[]>;
type SearchScope = "all" | "themes" | "stocks";
type DestinationCategory = "overview" | "broad-market" | "sectors" | "industries";

interface DestinationItem {
    kind: "destination";
    key: string;
    title: string;
    subtitle: string;
    href: string;
    badgeLabel: string;
    category: DestinationCategory;
    keywords: string[];
}

interface StockResultItem {
    kind: "stock";
    key: string;
    ticker: string;
    displayTicker: string;
    themes: ThemeEntry[];
    score: number;
}

type SearchResultItem = DestinationItem | StockResultItem;

interface SearchSection {
    id: string;
    label: string;
    items: Array<{ item: SearchResultItem; flatIndex: number }>;
}

interface StockSearchProps {
    searchIndex: StockSearchIndex;
}

const OVERVIEW_DESTINATIONS: DestinationItem[] = [
    {
        kind: "destination",
        key: "overview-performance",
        title: "Performance",
        subtitle: "Market heatmap, breadth & gainers, combined, and forecaster",
        href: "/performance",
        badgeLabel: "Overview",
        category: "overview",
        keywords: ["heatmap", "returns", "breadth", "gainers", "combined", "forecaster", "50 sma", "200 sma"],
    },
    {
        kind: "destination",
        key: "overview-sector-rotation",
        title: "Sector Rotation",
        subtitle: "Relative Rotation Graph (RRG) across sectors & themes",
        href: "/sector-rotation",
        badgeLabel: "Overview",
        category: "overview",
        keywords: ["rrg", "relative rotation graph", "quadrant", "leading", "weakening", "lagging", "improving"],
    },
    {
        kind: "destination",
        key: "overview-watchlist",
        title: "Custom Watchlist",
        subtitle: "Stock watchlists with inline sector context & scanners",
        href: "/watchlist",
        badgeLabel: "Overview",
        category: "overview",
        keywords: ["watchlist", "portfolio", "scanner", "52w", "overlap", "ema stretch"],
    },
    {
        kind: "destination",
        key: "overview-theme-overview",
        title: "Theme Overview",
        subtitle: "Cross-theme summary cards & breadth breakdown",
        href: "/theme-overview",
        badgeLabel: "Overview",
        category: "overview",
        keywords: ["themes", "overview", "cards", "summary"],
    },
    {
        kind: "destination",
        key: "overview-stocks-master",
        title: "Stocks Master",
        subtitle: "Full NSE universe stock screener & performance table",
        href: "/stocks-master",
        badgeLabel: "Overview",
        category: "overview",
        keywords: ["stocks", "master", "screener", "universe", "all stocks"],
    },
];

const THEME_DESTINATIONS: DestinationItem[] = [
    ...BROAD_MARKET.map((c) => ({
        kind: "destination" as const,
        key: `broad-market-${c.id}`,
        title: c.title,
        subtitle: c.description,
        href: `/broad-market/${c.id}`,
        badgeLabel: "Broad Market",
        category: "broad-market" as const,
        keywords: c.id === "market_breadth_ipo"
            ? ["ipo", "new listing", "debut", "recent", "fresh"]
            : [c.id.replace(/_/g, " "), "index", "nifty"],
    })),
    ...SECTORS.map((c) => ({
        kind: "destination" as const,
        key: `sectors-${c.id}`,
        title: c.title,
        subtitle: c.description,
        href: `/sectors/${c.id}`,
        badgeLabel: "Sector",
        category: "sectors" as const,
        keywords: [c.id.replace(/_/g, " "), "sector"],
    })),
    ...INDUSTRIES.map((c) => ({
        kind: "destination" as const,
        key: `industries-${c.id}`,
        title: c.title,
        subtitle: c.description,
        href: `/industries/${c.id}`,
        badgeLabel: "Industry",
        category: "industries" as const,
        keywords: [c.id.replace(/_/g, " "), "industry", "theme"],
    })),
];

const DESTINATION_CATALOG: DestinationItem[] = [
    ...OVERVIEW_DESTINATIONS,
    ...THEME_DESTINATIONS,
];

const QUICK_JUMP_ITEMS: DestinationItem[] = [
    ...OVERVIEW_DESTINATIONS,
    ...THEME_DESTINATIONS.slice(0, 3), // Nifty 50, Nifty Next 50, Nifty 500
];

const CATEGORY_PRIORITY: Record<DestinationCategory, number> = {
    overview: 0,
    sectors: 1,
    "broad-market": 2,
    industries: 3,
};

function scoreDestination(dest: DestinationItem, qLower: string): number | null {
    const titleLower = dest.title.toLowerCase();
    const subtitleLower = dest.subtitle.toLowerCase();
    const exactKeyword = dest.keywords.some((kw) => kw.toLowerCase() === qLower);

    if (titleLower === qLower || exactKeyword) return 0;
    if (titleLower.startsWith(qLower)) return 1;

    const words = titleLower.split(/[\s&/-]+/);
    if (words.some((w) => w.startsWith(qLower))) return 2;

    if (titleLower.includes(qLower)) return 3;

    if (
        subtitleLower.includes(qLower) ||
        dest.keywords.some((kw) => kw.toLowerCase().includes(qLower))
    ) {
        return 4;
    }

    return null;
}

function getCategoryPillClass(cat: string): string {
    switch (cat) {
        case "overview":
            return "bg-slate-700/40 text-slate-200 border-slate-600/60";
        case "broad-market":
            return "bg-blue-500/15 text-blue-400 border-blue-500/25";
        case "sectors":
            return "bg-purple-500/15 text-purple-400 border-purple-500/25";
        case "industries":
            return "bg-emerald-500/15 text-emerald-400 border-emerald-500/25";
        default:
            return "bg-slate-500/15 text-slate-400 border-slate-500/25";
    }
}

function DestinationIcon({ category }: { category: DestinationCategory }) {
    const cls = "h-3.5 w-3.5 shrink-0";
    switch (category) {
        case "overview":
            return <LayoutGrid className={`${cls} text-slate-400`} aria-hidden="true" />;
        case "broad-market":
            return <BarChart3 className={`${cls} text-blue-400`} aria-hidden="true" />;
        case "sectors":
            return <TrendingUp className={`${cls} text-purple-400`} aria-hidden="true" />;
        case "industries":
            return <Factory className={`${cls} text-emerald-400`} aria-hidden="true" />;
    }
}

export function StockSearch({ searchIndex }: StockSearchProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [scope, setScope] = useState<SearchScope>("all");
    const [highlightedIndex, setHighlightedIndex] = useState(0);

    const dialogRef = useRef<HTMLDialogElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const listboxId = useId();
    const router = useRouter();

    // All tickers sorted alphabetically (pre-computed once)
    const allTickers = useMemo(() => Object.keys(searchIndex).sort(), [searchIndex]);

    // Unified ranked search sections + flattened navigation items
    const { sections, flatItems } = useMemo<{
        sections: SearchSection[];
        flatItems: SearchResultItem[];
    }>(() => {
        const qTrim = query.trim();

        if (!qTrim) {
            if (scope === "stocks") {
                return { sections: [], flatItems: [] };
            }
            const quickItems = scope === "themes"
                ? THEME_DESTINATIONS.slice(0, 8)
                : QUICK_JUMP_ITEMS;
            const flat: SearchResultItem[] = [...quickItems];
            return {
                sections: [
                    {
                        id: "quick-jump",
                        label: scope === "themes" ? "Featured Sectors & Themes" : "Quick Jump",
                        items: quickItems.map((item, idx) => ({ item, flatIndex: idx })),
                    },
                ],
                flatItems: flat,
            };
        }

        const qLower = qTrim.toLowerCase();
        const qUpper = qTrim.toUpperCase();

        // 1. Score matching Destinations (Overview + Broad Market + Sectors + Industries)
        const matchedDestScored = scope === "stocks"
            ? []
            : DESTINATION_CATALOG
                .map((dest) => ({ dest, score: scoreDestination(dest, qLower) }))
                .filter((entry): entry is { dest: DestinationItem; score: number } => entry.score !== null)
                .sort((a, b) => {
                    if (a.score !== b.score) return a.score - b.score;
                    const catDiff = CATEGORY_PRIORITY[a.dest.category] - CATEGORY_PRIORITY[b.dest.category];
                    if (catDiff !== 0) return catDiff;
                    return a.dest.title.localeCompare(b.dest.title);
                });

        // 2. Score matching Stocks
        const matchedStocksScored: StockResultItem[] = scope === "themes"
            ? []
            : allTickers
                .reduce<StockResultItem[]>((acc, ticker) => {
                    const clean = getTickerLabel(ticker);
                    let score: number | null = null;
                    if (clean === qUpper || ticker === qUpper) score = 0;
                    else if (clean.startsWith(qUpper)) score = 1;
                    else if (clean.includes(qUpper) || ticker.includes(qUpper)) score = 2;

                    if (score !== null) {
                        acc.push({
                            kind: "stock",
                            key: `stock-${ticker}`,
                            ticker,
                            displayTicker: clean,
                            themes: searchIndex[ticker] ?? [],
                            score,
                        });
                    }
                    return acc;
                }, [])
                .sort((a, b) => {
                    if (a.score !== b.score) return a.score - b.score;
                    return a.displayTicker.localeCompare(b.displayTicker);
                });

        // Split exact ticker matches so exact stock hits (e.g. "TCS") rank at #1 even in All mode
        const exactStockMatches = scope === "all"
            ? matchedStocksScored.filter((s) => s.score === 0)
            : [];
        const remainingStocks = scope === "all"
            ? matchedStocksScored.filter((s) => s.score > 0).slice(0, 15)
            : matchedStocksScored.slice(0, 30);

        const destCap = scope === "themes" ? 30 : 12;
        const cappedDests = matchedDestScored.slice(0, destCap).map((m) => m.dest);

        const nextSections: SearchSection[] = [];
        const nextFlat: SearchResultItem[] = [];

        const pushSection = (id: string, label: string, items: SearchResultItem[]) => {
            if (items.length === 0) return;
            const mapped = items.map((item) => {
                const flatIndex = nextFlat.length;
                nextFlat.push(item);
                return { item, flatIndex };
            });
            nextSections.push({ id, label, items: mapped });
        };

        if (exactStockMatches.length > 0) {
            pushSection("exact-match", "Exact Match", exactStockMatches);
        }
        if (cappedDests.length > 0) {
            pushSection("sectors-themes", "Sectors, Themes & Views", cappedDests);
        }
        if (remainingStocks.length > 0) {
            pushSection("stocks", "Stocks", remainingStocks);
        }

        return { sections: nextSections, flatItems: nextFlat };
    }, [query, scope, allTickers, searchIndex]);

    // Clamp highlightedIndex when results change
    useEffect(() => {
        setHighlightedIndex(0);
    }, [query, scope]);

    // Global shortcut: ⌘K / Ctrl+K toggle + Custom Event Listener
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
                e.preventDefault();
                setIsOpen((prev) => !prev);
            }
        };

        const handleOpenSearch = () => setIsOpen(true);

        document.addEventListener("keydown", handleKeyDown);
        window.addEventListener("open-stock-search", handleOpenSearch);

        return () => {
            document.removeEventListener("keydown", handleKeyDown);
            window.removeEventListener("open-stock-search", handleOpenSearch);
        };
    }, []);

    // Sync native <dialog> showModal() / close() with React state
    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        if (isOpen) {
            if (!dialog.open) {
                dialog.showModal();
            }
            requestAnimationFrame(() => inputRef.current?.focus());
        } else {
            if (dialog.open) {
                dialog.close();
            }
            setQuery("");
            setScope("all");
            setHighlightedIndex(0);
        }
    }, [isOpen]);

    // Safari / fallback light-dismiss handler when HTMLDialogElement.closedBy is missing
    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

        const isOutside = (e: PointerEvent) => {
            const r = dialog.getBoundingClientRect();
            return (
                e.clientX < r.left ||
                e.clientX > r.right ||
                e.clientY < r.top ||
                e.clientY > r.bottom
            );
        };

        let pressedOutside = false;
        const onPointerDown = (e: PointerEvent) => {
            if (dialog.open) pressedOutside = isOutside(e);
        };
        const onPointerUp = (e: PointerEvent) => {
            if (dialog.open && pressedOutside && isOutside(e)) {
                dialog.close();
            }
            pressedOutside = false;
        };

        dialog.addEventListener("pointerdown", onPointerDown);
        dialog.addEventListener("pointerup", onPointerUp);
        return () => {
            dialog.removeEventListener("pointerdown", onPointerDown);
            dialog.removeEventListener("pointerup", onPointerUp);
        };
    }, []);

    // Scroll highlighted item into view
    useEffect(() => {
        if (listRef.current && flatItems.length > 0) {
            const highlighted = listRef.current.querySelector(`[data-index="${highlightedIndex}"]`);
            highlighted?.scrollIntoView({ block: "nearest" });
        }
    }, [highlightedIndex, flatItems.length]);

    const navigateTo = useCallback(
        (href: string) => {
            router.push(href);
            setIsOpen(false);
        },
        [router]
    );

    const navigateToPrimaryTheme = useCallback(
        (themes: ThemeEntry[]) => {
            if (!themes || themes.length === 0) return;
            const industry = themes.find((t) => t.category === "industries");
            const sector = themes.find((t) => t.category === "sectors");
            const target = industry || sector || themes[0];
            navigateTo(`/${target.category}/${target.id}`);
        },
        [navigateTo]
    );

    const activateItem = useCallback(
        (item: SearchResultItem | undefined) => {
            if (!item) return;
            if (item.kind === "destination") {
                navigateTo(item.href);
            } else {
                navigateToPrimaryTheme(item.themes);
            }
        },
        [navigateTo, navigateToPrimaryTheme]
    );

    const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "ArrowDown") {
            e.preventDefault();
            setHighlightedIndex((prev) =>
                flatItems.length === 0 ? 0 : Math.min(prev + 1, flatItems.length - 1)
            );
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHighlightedIndex((prev) => Math.max(prev - 1, 0));
        } else if (e.key === "Enter" && flatItems.length > 0) {
            e.preventDefault();
            activateItem(flatItems[highlightedIndex]);
        }
    };

    const handleScopeSelect = (nextScope: SearchScope) => {
        setScope(nextScope);
        inputRef.current?.focus();
    };

    const activeOptionId =
        flatItems[highlightedIndex] ? `${listboxId}-opt-${highlightedIndex}` : undefined;

    return (
        <dialog
            ref={dialogRef}
            aria-label="Universal search"
            onClose={() => setIsOpen(false)}
            className="universal-search-dialog mx-auto mt-[12vh] mb-auto w-[calc(100%-2rem)] max-w-lg bg-transparent p-0 border-0 outline-none shadow-none"
            {...({ closedby: "any" } as Record<string, string>)}
        >
            <div className="w-full bg-[#0d0d14] border border-[#2a2a3e] rounded-xl shadow-2xl shadow-black/60 overflow-hidden text-slate-200">
                {/* Search Input */}
                <div className="flex items-center gap-3 px-4 py-3 border-b border-[#1e1e2e]">
                    <Search className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                    <input
                        ref={inputRef}
                        type="text"
                        role="combobox"
                        aria-expanded={flatItems.length > 0}
                        aria-controls={listboxId}
                        aria-activedescendant={activeOptionId}
                        aria-autocomplete="list"
                        placeholder="Search stocks, sectors, industries, or views..."
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={handleInputKeyDown}
                        className="flex-1 bg-transparent text-sm text-slate-200 placeholder-slate-600 focus:outline-none"
                        autoComplete="off"
                        spellCheck={false}
                    />
                    {query && (
                        <button
                            type="button"
                            aria-label="Clear search query"
                            onClick={() => {
                                setQuery("");
                                inputRef.current?.focus();
                            }}
                            className="p-1 rounded-md hover:bg-[#1e1e2e] text-slate-500 hover:text-slate-300 transition-colors cursor-pointer"
                        >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                    )}
                    <button
                        type="button"
                        aria-label="Close search"
                        onClick={() => setIsOpen(false)}
                        className="px-1.5 py-0.5 rounded bg-[#151521] border border-[#2a2a3e] text-[10px] font-mono text-slate-400 hover:text-slate-200 hover:border-slate-500 transition-colors cursor-pointer"
                    >
                        Esc
                    </button>
                </div>

                {/* Scope Tabs */}
                <div
                    role="tablist"
                    aria-label="Search scope"
                    className="flex items-center gap-1.5 px-4 py-2 border-b border-[#1e1e2e] bg-[#0a0a10]"
                >
                    {(
                        [
                            { id: "all", label: "All" },
                            { id: "themes", label: "Sectors & Themes" },
                            { id: "stocks", label: "Stocks" },
                        ] as const
                    ).map((tab) => {
                        const isActive = scope === tab.id;
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                role="tab"
                                aria-selected={isActive}
                                onClick={() => handleScopeSelect(tab.id)}
                                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                                    isActive
                                        ? "bg-blue-600/20 text-blue-300 border border-blue-500/40"
                                        : "text-slate-400 hover:text-slate-200 hover:bg-[#151521] border border-transparent"
                                }`}
                            >
                                {tab.label}
                            </button>
                        );
                    })}
                </div>

                {/* Results */}
                <div
                    id={listboxId}
                    ref={listRef}
                    role="listbox"
                    aria-label="Search results"
                    className="max-h-[52vh] overflow-y-auto py-2 custom-scrollbar"
                >
                    {sections.length === 0 ? (
                        <div className="px-4 py-8 text-center">
                            {query.trim() === "" ? (
                                <>
                                    <p className="text-sm text-slate-400">
                                        Type a stock ticker (e.g. TCS, RELIANCE, HDFCBANK) to find its sectors & themes
                                    </p>
                                    <div className="mt-3 flex items-center justify-center gap-1.5 text-xs text-slate-600">
                                        <kbd className="px-1.5 py-0.5 bg-[#1e1e2e] border border-[#2a2a3e] rounded text-slate-400 font-mono">⌘K</kbd>
                                        <span>to toggle</span>
                                        <span className="mx-1">·</span>
                                        <kbd className="px-1.5 py-0.5 bg-[#1e1e2e] border border-[#2a2a3e] rounded text-slate-400 font-mono">↑↓</kbd>
                                        <span>to navigate</span>
                                        <span className="mx-1">·</span>
                                        <kbd className="px-1.5 py-0.5 bg-[#1e1e2e] border border-[#2a2a3e] rounded text-slate-400 font-mono">↵</kbd>
                                        <span>to open</span>
                                    </div>
                                </>
                            ) : (
                                <p className="text-sm text-slate-500">
                                    No results found for &ldquo;{query.trim()}&rdquo;
                                </p>
                            )}
                        </div>
                    ) : (
                        sections.map((section) => (
                            <div key={section.id} className="mb-1.5 last:mb-0">
                                <div className="px-4 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                    {section.label}
                                </div>
                                {section.items.map(({ item, flatIndex }) => {
                                    const isHighlighted = flatIndex === highlightedIndex;
                                    const optId = `${listboxId}-opt-${flatIndex}`;

                                    if (item.kind === "destination") {
                                        return (
                                            <div
                                                key={item.key}
                                                id={optId}
                                                role="option"
                                                aria-selected={isHighlighted}
                                                data-index={flatIndex}
                                                onMouseEnter={() => setHighlightedIndex(flatIndex)}
                                                onClick={() => navigateTo(item.href)}
                                                className={`px-4 py-2 transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                                                    isHighlighted ? "bg-blue-500/12" : "hover:bg-[#111118]"
                                                }`}
                                            >
                                                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                                    <DestinationIcon category={item.category} />
                                                    <div className="min-w-0 flex-1">
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-sm font-medium text-slate-200 truncate">
                                                                {item.title}
                                                            </span>
                                                            <span
                                                                className={`px-1.5 py-0.2 text-[10px] font-medium rounded-full border shrink-0 ${getCategoryPillClass(
                                                                    item.category
                                                                )}`}
                                                            >
                                                                {item.badgeLabel}
                                                            </span>
                                                        </div>
                                                        {item.subtitle && (
                                                            <p className="text-[11px] text-slate-500 truncate mt-0.5">
                                                                {item.subtitle}
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>
                                                {isHighlighted ? (
                                                    <kbd className="shrink-0 px-1.5 py-0.5 bg-[#1e1e2e] border border-[#2a2a3e] rounded text-[10px] text-slate-400 font-mono">
                                                        ↵
                                                    </kbd>
                                                ) : (
                                                    <ArrowRight className="h-3.5 w-3.5 text-slate-600 shrink-0" aria-hidden="true" />
                                                )}
                                            </div>
                                        );
                                    }

                                    return (
                                        <div
                                            key={item.key}
                                            id={optId}
                                            role="option"
                                            aria-selected={isHighlighted}
                                            data-index={flatIndex}
                                            onMouseEnter={() => setHighlightedIndex(flatIndex)}
                                            onClick={() => navigateToPrimaryTheme(item.themes)}
                                            className={`px-4 py-2.5 transition-colors cursor-pointer ${
                                                isHighlighted ? "bg-blue-500/12" : "hover:bg-[#111118]"
                                            }`}
                                        >
                                            <div className="flex items-center justify-between gap-3">
                                                <div className="flex-1 min-w-0">
                                                    <span className="text-sm font-semibold text-slate-200 font-mono">
                                                        {item.displayTicker}
                                                    </span>
                                                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                                                        {item.themes.map((theme) => (
                                                            <button
                                                                key={theme.id}
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    navigateTo(`/${theme.category}/${theme.id}`);
                                                                }}
                                                                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded-full border transition-all hover:brightness-125 cursor-pointer ${getCategoryPillClass(
                                                                    theme.category
                                                                )}`}
                                                            >
                                                                {theme.title}
                                                                <ArrowRight className="h-2.5 w-2.5 opacity-60" aria-hidden="true" />
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                                {isHighlighted && (
                                                    <kbd className="shrink-0 px-1.5 py-0.5 bg-[#1e1e2e] border border-[#2a2a3e] rounded text-[10px] text-slate-400 font-mono">
                                                        ↵
                                                    </kbd>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        ))
                    )}
                </div>

                {/* Footer */}
                <div className="px-4 py-2 border-t border-[#1e1e2e] flex items-center justify-between text-[10px] text-slate-500 bg-[#0a0a10]">
                    <span>
                        {query.trim()
                            ? `${flatItems.length} result${flatItems.length !== 1 ? "s" : ""}`
                            : `${DESTINATION_CATALOG.length} sectors, themes & views · ${allTickers.length} stocks`}
                    </span>
                    <span className="flex items-center gap-1">
                        <kbd className="px-1 py-0.2 bg-[#151521] border border-[#2a2a3e] rounded font-mono text-slate-400">↑↓</kbd>
                        <span>navigate</span>
                        <span className="mx-1">·</span>
                        <kbd className="px-1 py-0.2 bg-[#151521] border border-[#2a2a3e] rounded font-mono text-slate-400">↵</kbd>
                        <span>open</span>
                    </span>
                </div>
            </div>
        </dialog>
    );
}

// Trigger button for standalone use
export function StockSearchTrigger({ onClick }: { onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="flex items-center gap-2 w-full px-3 py-2 bg-[#111118] border border-[#1e1e2e] rounded-lg text-slate-500 hover:text-slate-300 hover:border-[#2a2a3e] transition-colors group cursor-pointer"
        >
            <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="text-xs flex-1 text-left truncate">Search anything...</span>
            <kbd
                aria-hidden="true"
                className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-[#0d0d14] border border-[#2a2a3e] rounded text-[10px] font-mono text-slate-600 group-hover:text-slate-400 transition-colors shrink-0"
            >
                <Command className="h-2.5 w-2.5" />K
            </kbd>
        </button>
    );
}
