import type { Metadata } from "next";
import { getStockSearchIndex, getMarket52WHistory, getConstituentPerformance, getWatchlistSectorSummaries } from "@/lib/data";
import { CustomWatchlistRRGClient } from "@/components/CustomWatchlistRRGClient";

export const metadata: Metadata = {
    title: "Custom Watchlist RRG",
    description: "Build custom stock watchlists and analyze Relative Rotation Graphs relative to Broad Market and Sectoral Benchmarks.",
};

export default function CustomWatchlistPage() {
    const stockSearchIndex = getStockSearchIndex();
    const market52WHistory = getMarket52WHistory();
    const constituentPerformance = getConstituentPerformance();
    const sectorSummaries = getWatchlistSectorSummaries();

    return (
        <CustomWatchlistRRGClient
            stockSearchIndex={stockSearchIndex}
            initial52WHistory={market52WHistory}
            initialConstituentPerformance={constituentPerformance}
            sectorSummaries={sectorSummaries}
        />
    );
}
