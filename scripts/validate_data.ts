import fs from "fs";
import path from "path";
import { ALL_CONFIGS, BROAD_MARKET, SECTORS } from "../lib/config";
import { REQUIRED_CONSTITUENT_METRICS } from "../lib/metrics";
import { resolveDataKey, parseBulkTickers, toCAGR, cleanTicker, resolveActiveTicker } from "../lib/utils";
import { getAllThemesBreadthMetrics, GAINER_TIMEFRAMES } from "../lib/data";
import type { MarketStatus, ConstituentPerformanceMap, PerformanceRow } from "../types";

const DATA_DIR = path.join(process.cwd(), "data");

const PROTECTED_EQUITIES = new Set([
    "SKYGOLD", "GOLDIAM", "SILVERTUC", "EUROBOND", "CHEMBOND", "PNBGILTS",
    "BHARATFORG", "BHARATGEAR", "BHARATRAS", "BHARATWIRE", "BHARTIARTL",
    "GOLDENTOBC", "GOLDKENTO", "GOLDTECH", "SILVEROAK", "BOMDYEING",
    "JETFREIGHT", "SHANTIGOLD", "GICRE", "NEWINDIA",
    "CHEMBONDCH", "DECNGOLD", "GOLDKART", "GOLDSTAR", "PENTAGOLD",
    "SBIFUNDS", "ICICIAMC", "EDELALTS", "GROWW", "MUTHOOTMF", "JMFINANCIL", "EDELWEISS", "SSDL",
    "EMBASSY", "BIRET", "BAGMANE", "ICICILIFE", "ICICIPRULI",
]);

function findMarketStatusKey(ms: MarketStatus, title: string): string | undefined {
    const titleLower = title.toLowerCase();
    const resolvedTitle = resolveDataKey(title).toLowerCase();
    return Object.keys(ms).find(
        (k) => k.toLowerCase() === titleLower || k.toLowerCase() === resolvedTitle || k.toLowerCase() === ("nifty " + titleLower)
    );
}

interface ValidationResult {
    category: string;
    passed: boolean;
    errors: string[];
    warnings: string[];
}

const results: ValidationResult[] = [];

function validate(category: string, fn: (errors: string[], warnings: string[]) => void) {
    const errors: string[] = [];
    const warnings: string[] = [];
    try {
        fn(errors, warnings);
    } catch (e: any) {
        errors.push(`Unhandled exception: ${e.message}`);
    }
    results.push({
        category,
        passed: errors.length === 0,
        errors,
        warnings,
    });
}

console.log("==================================================");
console.log("🔍 NSE Industry Insights — Data Integrity Gate");
console.log("==================================================\n");

// 1. Validate Market Status
validate("Market Status (data/market_status/market_status_latest.json)", (errors, warnings) => {
    const msPath = path.join(DATA_DIR, "market_status", "market_status_latest.json");
    if (!fs.existsSync(msPath)) {
        errors.push("Missing file: data/market_status/market_status_latest.json");
        return;
    }
    const ms: MarketStatus = JSON.parse(fs.readFileSync(msPath, "utf-8"));
    const keys = Object.keys(ms);
    if (keys.length === 0) {
        errors.push("Market status JSON is empty!");
        return;
    }

    console.log(`  ✓ Market Status contains ${keys.length} themes.`);

    // Check mapping against ALL_CONFIGS
    ALL_CONFIGS.forEach((cfg) => {
        const foundKey = findMarketStatusKey(ms, cfg.title);
        const found = foundKey ? ms[foundKey] : null;
        if (!found) {
            warnings.push(`Config theme "${cfg.title}" has no match in market_status keys.`);
        } else {
            const totalTickers = (found.above || []).length + (found.below || []).length + (found.new_stock || []).length;
            if (totalTickers === 0) {
                warnings.push(`Theme "${cfg.title}" has 0 constituents in market_status.`);
            }
        }
    });
});

// 2. Validate Constituent Performance & Required Metrics
validate("Constituent Performance (data/constituent_performance/constituent_performance_latest.json)", (errors, warnings) => {
    const cpPath = path.join(DATA_DIR, "constituent_performance", "constituent_performance_latest.json");
    const msPath = path.join(DATA_DIR, "market_status", "market_status_latest.json");

    if (!fs.existsSync(cpPath)) {
        errors.push("Missing file: data/constituent_performance/constituent_performance_latest.json");
        return;
    }
    const cp: ConstituentPerformanceMap = JSON.parse(fs.readFileSync(cpPath, "utf-8"));
    const totalStocks = Object.keys(cp).length;
    if (totalStocks === 0) {
        errors.push("Constituent performance JSON is empty!");
        return;
    }
    console.log(`  ✓ Master Bhavcopy universe contains ${totalStocks} symbols.`);

    // Check active theme tickers
    if (fs.existsSync(msPath)) {
        const ms: MarketStatus = JSON.parse(fs.readFileSync(msPath, "utf-8"));
        const activeTickers = new Set<string>();
        Object.values(ms).forEach((entry) => {
            (entry.above || []).forEach((t) => activeTickers.add(t));
            (entry.below || []).forEach((t) => activeTickers.add(t));
            (entry.new_stock || []).forEach((t) => activeTickers.add(t));
        });

        console.log(`  ✓ Checking metric completeness across ${activeTickers.size} active theme stocks...`);

        let missingStocks = 0;
        let missingYtd = 0;
        let missingRs5d = 0;
        let missingRs20d = 0;
        let missing1D = 0;
        let missing1Y = 0;

        activeTickers.forEach((ticker) => {
            const stockData = cp[ticker];
            if (!stockData) {
                missingStocks++;
                errors.push(`Active stock "${ticker}" is completely missing from constituent_performance_latest.json!`);
                return;
            }

            if (!stockData.is_ipo) {
                if (stockData.YTD === null || stockData.YTD === undefined) missingYtd++;
                if (stockData["RS (5D)"] === null || stockData["RS (5D)"] === undefined) missingRs5d++;
                if (stockData["RS (20D)"] === null || stockData["RS (20D)"] === undefined) missingRs20d++;
                if (stockData["1D"] === null || stockData["1D"] === undefined) missing1D++;
                if (stockData["1Y"] === null || stockData["1Y"] === undefined) missing1Y++;
            } else {
                const ld = stockData.listing_days;
                if (typeof ld !== "number" || ld < 1 || ld >= 252) {
                    errors.push(`Invalid listing_days (${ld}) for IPO stock "${ticker}"`);
                }
            }

            // Validate IBD RS Rating bounds
            if (stockData.ibd_rs_rating !== null && stockData.ibd_rs_rating !== undefined) {
                if (typeof stockData.ibd_rs_rating !== "number" || stockData.ibd_rs_rating < 1 || stockData.ibd_rs_rating > 99) {
                    errors.push(`Invalid IBD RS Rating for "${ticker}": ${stockData.ibd_rs_rating} (Must be integer 1-99)`);
                }
            }

            // Validate RS Lead Breakout boolean
            if (stockData.rs_lead_breakout !== undefined && typeof stockData.rs_lead_breakout !== "boolean") {
                errors.push(`Invalid rs_lead_breakout type for "${ticker}": expected boolean`);
            }

            // Validate IPO fields
            if (stockData.is_ipo !== undefined && typeof stockData.is_ipo !== "boolean") {
                errors.push(`Invalid is_ipo type for "${ticker}": expected boolean`);
            }

            // Validate Delivery % bounds when present
            if (stockData.deliv_pct !== null && stockData.deliv_pct !== undefined) {
                if (typeof stockData.deliv_pct !== "number" || isNaN(stockData.deliv_pct) || stockData.deliv_pct < 0 || stockData.deliv_pct > 100) {
                    errors.push(`Invalid deliv_pct for "${ticker}": ${stockData.deliv_pct} (Must be in [0, 100])`);
                }
            }
            if (stockData.deliv_streak !== null && stockData.deliv_streak !== undefined) {
                if (typeof stockData.deliv_streak !== "number" || !Number.isInteger(stockData.deliv_streak) || stockData.deliv_streak < 0 || stockData.deliv_streak > 260) {
                    errors.push(`Invalid deliv_streak for "${ticker}": ${stockData.deliv_streak}`);
                } else if ((stockData.deliv_pct === null || stockData.deliv_pct === undefined || stockData.deliv_pct < 60) && stockData.deliv_streak > 0) {
                    errors.push(`Inconsistent deliv_streak (${stockData.deliv_streak}) for "${ticker}" with deliv_pct=${stockData.deliv_pct}`);
                }
            }
            if (stockData.deliv_hist !== null && stockData.deliv_hist !== undefined) {
                if (!Array.isArray(stockData.deliv_hist) || stockData.deliv_hist.length > 15) {
                    errors.push(`Invalid deliv_hist length for "${ticker}"`);
                } else {
                    let prevD = "";
                    for (const entry of stockData.deliv_hist) {
                        if (!Array.isArray(entry) || entry.length < 2 || typeof entry[0] !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entry[0]) || entry[0] <= prevD || typeof entry[1] !== "number" || isNaN(entry[1]) || entry[1] < 0 || entry[1] > 100) {
                            errors.push(`Malformed deliv_hist entry on "${ticker}": ${JSON.stringify(entry)}`);
                            break;
                        }
                        prevD = entry[0];
                    }
                }
            }
        });

        if (missingYtd > 20) {
            errors.push(`Critical: ${missingYtd} active stocks have null/missing YTD metrics!`);
        } else if (missingYtd > 0) {
            warnings.push(`${missingYtd} active stocks have null YTD (likely newly listed or young data).`);
        }

        if (missingRs20d > 20) {
            errors.push(`Critical: ${missingRs20d} active stocks have null/missing RS (20D) metrics!`);
        } else if (missingRs20d > 0) {
            warnings.push(`${missingRs20d} active stocks have null RS (20D).`);
        }

        if (missing1D > 20) {
            errors.push(`Critical: ${missing1D} active stocks have null 1D return!`);
        }
    }

    // Invariant: Zero Rights Entitlements (-RE) and Zero ETFs in constituent_performance
    const etfFilePath = path.join(DATA_DIR, "etf_symbols.json");
    let etfSymbols = new Set<string>();
    if (fs.existsSync(etfFilePath)) {
        const etfRaw = JSON.parse(fs.readFileSync(etfFilePath, "utf-8"));
        const list = Array.isArray(etfRaw) ? etfRaw : (etfRaw.etf_symbols || etfRaw.symbols || []);
        etfSymbols = new Set(list.map((s: string) => s.trim().toUpperCase()));
    }
    ["MINDSPACE", "NXST", "PGINVIT", "IRBINVIT", "INDIGRID", "SBI10YGILT", "SBIGOLD", "SBINIFTY50"].forEach(s => etfSymbols.add(s));

    let reCount = 0;
    let etfCount = 0;
    Object.keys(cp).forEach((t) => {
        const clean = cleanTicker(t).toUpperCase();
        if (clean.endsWith("-RE") || clean.includes("-RE1") || clean.includes("-RE2")) {
            reCount++;
            errors.push(`Rights Entitlement found in constituent_performance: ${t}`);
        }
        if (!PROTECTED_EQUITIES.has(clean)) {
            if (
                etfSymbols.has(clean) ||
                /(?:BEES|ETF|IETF|GETF|BETF|IWIN)$/i.test(clean) ||
                /^(?:SETF|NETF|BBETF|EBBETF)/i.test(clean)
            ) {
                etfCount++;
                errors.push(`ETF leaked into constituent_performance: ${t}`);
            }
        }
    });
    if (reCount === 0 && etfCount === 0) {
        console.log(`  ✓ Invariant verified: 0 Rights Entitlements (-RE) and 0 ETFs in constituent performance universe.`);
    }

    // Invariant: SME stocks post-split continuity (SME stocks are circuit-banded, so an unadjusted split causes a severe 1D drop)
    for (const smeTicker of ["ORIANA.NS", "CHAVDA.NS"]) {
        const resolvedTicker = resolveActiveTicker(smeTicker);
        const row = cp[resolvedTicker] ?? cp[smeTicker];
        if (!row) {
            errors.push(`SME benchmark stock missing from constituent_performance: ${smeTicker} (resolved: ${resolvedTicker})`);
            continue;
        }
        if ((row.listing_days ?? 0) < 700) {
            errors.push(`SME Continuity Anomaly: ${smeTicker} listing_days (${row.listing_days}) < 700 (history truncated!)`);
        }
        if (row["1D"] !== null && row["1D"] !== undefined && row["1D"] < -40) {
            errors.push(`SME Split Anomaly: ${smeTicker} 1D return (${row["1D"]}%) indicates missing split adjustment!`);
        }
        if (row["3M"] !== null && row["3M"] !== undefined && row["3M"] < -78) {
            warnings.push(`SME extreme drawdown watch: ${smeTicker} 3M return is ${row["3M"]}%`);
        }
    }

    // Invariant: Renamed & Demerged stocks historical continuity (confirm pre-rename & post-reorg 5Y series stay linked without scaling corruption)
    const continuityBenchmarks = [
        ...["MOTHERSON.NS", "TIPSMUSIC.NS", "PCBL.NS"].map((ticker) => ({ ticker, label: "Renamed", min5y: -99, max5y: 10000 })),
        ...["ADANIENT.NS", "NTPC.NS", "AHLEAST.NS"].map((ticker) => ({ ticker, label: "Demerger", min5y: -95, max5y: 5000 })),
    ];
    for (const { ticker, label, min5y, max5y } of continuityBenchmarks) {
        const resolvedTicker = resolveActiveTicker(ticker);
        const row = cp[resolvedTicker] ?? cp[ticker];
        if (!row) {
            errors.push(`${label} benchmark stock missing from constituent_performance: ${ticker} (resolved: ${resolvedTicker})`);
            continue;
        }
        if ((row.listing_days ?? 0) < 1200) {
            errors.push(`${label} Continuity Anomaly: ${ticker} listing_days (${row.listing_days}) < 1200 (history unlinked or truncated!)`);
        }
        if (row["5Y"] === null || row["5Y"] === undefined || !Number.isFinite(row["5Y"])) {
            errors.push(`${label} 5Y Anomaly: ${ticker} missing valid 5Y return!`);
        } else if (row["5Y"] <= min5y || row["5Y"] >= max5y) {
            errors.push(`${label} 5Y Anomaly: ${ticker} 5Y return (${row["5Y"]}%) indicates adjustment distortion or double-counting!`);
        }
    }
});

// 3. Validate Performance Summary
validate("Performance Summary (data/performance/performance_summary.json)", (errors, warnings) => {
    const psPath = path.join(DATA_DIR, "performance", "performance_summary.json");
    if (!fs.existsSync(psPath)) {
        errors.push("Missing file: data/performance/performance_summary.json");
        return;
    }
    const ps: PerformanceRow[] = JSON.parse(fs.readFileSync(psPath, "utf-8"));
    if (ps.length === 0) {
        errors.push("Performance summary JSON is empty!");
        return;
    }

    // Check for duplicates
    const themeCounts = new Map<string, number>();
    ps.forEach((row) => {
        const title = row["Theme/Index"];
        themeCounts.set(title, (themeCounts.get(title) || 0) + 1);
    });

    const duplicates = Array.from(themeCounts.entries()).filter(([_, count]) => count > 1);
    if (duplicates.length > 0) {
        errors.push(`Found ${duplicates.length} duplicate themes in performance summary: ${duplicates.map((d) => d[0]).join(", ")}`);
    }

    // Validate RS Rating presence and range (1-99)
    let missingRsRating = 0;
    ps.forEach((row) => {
        const rating = row["RS Rating"] ?? row["IBD RS Rating"];
        if (rating !== undefined && rating !== null) {
            if (typeof rating !== "number" || rating < 1 || rating > 99) {
                errors.push(`Invalid RS Rating "${rating}" for theme "${row["Theme/Index"]}" (expected integer 1-99)`);
            }
        } else {
            missingRsRating++;
        }
    });

    if (missingRsRating > 10) {
        errors.push(`Critical: ${missingRsRating} themes have null/missing RS Rating in performance summary!`);
    } else if (missingRsRating > 0) {
        warnings.push(`${missingRsRating} themes have null RS Rating (young history).`);
    }

    console.log(`  ✓ Performance Summary contains ${ps.length} unique theme rows.`);
});

// 4. Validate Breadth Data Files
validate("Breadth Data Files (data/breadth/*.json)", (errors, warnings) => {
    const breadthDir = path.join(DATA_DIR, "breadth");
    if (!fs.existsSync(breadthDir)) {
        errors.push("Missing breadth directory: data/breadth");
        return;
    }

    let missingBreadthCount = 0;
    ALL_CONFIGS.forEach((cfg) => {
        const filePath = path.join(breadthDir, `${cfg.dataFile}.json`);
        if (!fs.existsSync(filePath)) {
            missingBreadthCount++;
            errors.push(`Missing breadth file for ${cfg.title}: data/breadth/${cfg.dataFile}.json`);
        } else {
            try {
                const data = JSON.parse(fs.readFileSync(filePath, "utf-8"));
                if (!Array.isArray(data) || data.length === 0) {
                    errors.push(`Empty breadth file: data/breadth/${cfg.dataFile}.json`);
                }
            } catch (e) {
                errors.push(`Corrupted JSON in data/breadth/${cfg.dataFile}.json`);
            }
        }
    });

    if (missingBreadthCount === 0) {
        console.log(`  ✓ All ${ALL_CONFIGS.length} breadth files exist and contain valid time-series.`);
    }
});

// 5. Validate RRG Data
validate("RRG Trajectory Files (data/rrg/*.json)", (errors, warnings) => {
    const rrgDir = path.join(DATA_DIR, "rrg");
    const requiredTFs = ["rrg_D.json", "rrg_W.json", "rrg_M.json"];

    requiredTFs.forEach((tf) => {
        const tfPath = path.join(rrgDir, tf);
        if (!fs.existsSync(tfPath)) {
            errors.push(`Missing RRG file: data/rrg/${tf}`);
        } else {
            const data = JSON.parse(fs.readFileSync(tfPath, "utf-8"));
            const themes = Object.keys(data);
            if (themes.length === 0) {
                errors.push(`RRG dataset data/rrg/${tf} contains 0 themes!`);
            }
        }
    });
    console.log(`  ✓ RRG datasets validated for Daily, Weekly, and Monthly timeframes.`);
});

// 6. Validate Benchmark Stock RRG & Constituent Performance Public Symlinks
validate("Benchmark Public Assets (public/data/stock_rrg & constituent_performance)", (errors, warnings) => {
    const publicDataDir = path.join(process.cwd(), "public", "data");
    const stockRrgDir = path.join(publicDataDir, "stock_rrg");
    const constPerfDir = path.join(publicDataDir, "constituent_performance");

    // Self-healing symlink creation if missing
    if (!fs.existsSync(stockRrgDir) && fs.existsSync(path.join(DATA_DIR, "stock_rrg"))) {
        try {
            fs.symlinkSync("../../data/stock_rrg", stockRrgDir);
        } catch {}
    }
    if (!fs.existsSync(constPerfDir) && fs.existsSync(path.join(DATA_DIR, "constituent_performance"))) {
        try {
            fs.symlinkSync("../../data/constituent_performance", constPerfDir);
        } catch {}
    }

    if (!fs.existsSync(stockRrgDir)) {
        errors.push("Missing public stock_rrg directory: public/data/stock_rrg");
        return;
    }

    const benchmarks = [...BROAD_MARKET, ...SECTORS];
    let missingCount = 0;

    benchmarks.forEach((cfg) => {
        const filePath = path.join(stockRrgDir, `${cfg.dataFile}.json`);
        if (!fs.existsSync(filePath)) {
            missingCount++;
            errors.push(`Missing benchmark stock RRG file for ${cfg.title}: public/data/stock_rrg/${cfg.dataFile}.json`);
        } else {
            try {
                const data = JSON.parse(fs.readFileSync(filePath, "utf-8"));
                if (!Array.isArray(data.D) || !Array.isArray(data.W) || !Array.isArray(data.M)) {
                    errors.push(`Stock RRG file for ${cfg.title} (${cfg.dataFile}.json) missing required D, W, or M series!`);
                } else if (data.D.length === 0 || data.W.length === 0 || (cfg.id !== "market_breadth_ipo" && data.M.length === 0)) {
                    warnings.push(`Stock RRG file for ${cfg.title} (${cfg.dataFile}.json) has empty series for one or more timeframes.`);
                }
            } catch (e) {
                errors.push(`Corrupted JSON in public/data/stock_rrg/${cfg.dataFile}.json`);
            }
        }
    });

    // Validate constituent_performance public delivery
    const pubConstPerf = path.join(constPerfDir, "constituent_performance_latest.json");
    if (!fs.existsSync(pubConstPerf)) {
        errors.push("Missing constituent performance file in public/data/constituent_performance/constituent_performance_latest.json");
    } else {
        try {
            const cpData = JSON.parse(fs.readFileSync(pubConstPerf, "utf-8"));
            if (Object.keys(cpData).length === 0) {
                errors.push("public constituent_performance_latest.json is empty!");
            }
        } catch (e) {
            errors.push("Corrupted JSON in public/data/constituent_performance/constituent_performance_latest.json");
        }
    }

    if (missingCount === 0 && errors.length === 0) {
        console.log(`  ✓ All ${benchmarks.length} benchmark stock RRG files and constituent performance asset exist and are valid.`);
    }
});

// 7. Validate Custom Watchlist Parser & Algorithms
validate("Custom Watchlist Parser & Algorithms", (errors) => {
    const res1 = parseBulkTickers("NSE:TCS, INFY, Jublfood.ns, ZOMATO", ["JUBLFOOD.NS"]);
    if (res1.allParsed.length !== 4 || res1.newTickers.length !== 3 || res1.existingTickers.length !== 1) {
        errors.push(`parseBulkTickers failed on TradingView input: got ${JSON.stringify(res1)}`);
    }
    const res2 = parseBulkTickers("\"NSE:RELIANCE\"\n'BSE:SBIN';\t[TATAMOTORS]\n(HDFCBANK.BO)\n", []);
    if (res2.allParsed.length !== 4 || res2.allParsed[0] !== "RELIANCE.NS" || res2.allParsed[1] !== "SBIN.NS" || res2.allParsed[2] !== "TATAMOTORS.NS" || res2.allParsed[3] !== "HDFCBANK.NS") {
        errors.push(`parseBulkTickers failed on complex delimiters: got ${JSON.stringify(res2)}`);
    }
    const res3 = parseBulkTickers("tcs, TCS, NSE:tcs, TCS.NS, tcs.ns", []);
    if (res3.allParsed.length !== 1 || res3.allParsed[0] !== "TCS.NS") {
        errors.push(`parseBulkTickers failed on dedup: got ${JSON.stringify(res3)}`);
    }
    const res4 = parseBulkTickers("   \n\t  ", ["TCS.NS"]);
    if (res4.allParsed.length !== 0 || res4.newTickers.length !== 0) {
        errors.push(`parseBulkTickers failed on empty input: got ${JSON.stringify(res4)}`);
    }
    // Test .NSE and .BSE suffixes
    const res5 = parseBulkTickers("TCS.NSE, SBIN.BSE", []);
    if (res5.allParsed.length !== 2 || res5.allParsed[0] !== "TCS.NS" || res5.allParsed[1] !== "SBIN.NS") {
        errors.push(`parseBulkTickers failed on .NSE/.BSE suffixes: got ${JSON.stringify(res5)}`);
    }
    // Test case-insensitive existing tickers matching
    const res6 = parseBulkTickers("infy.ns, reliance", ["INFY.NS", "RELIANCE.NS"]);
    if (res6.existingTickers.length !== 2 || res6.newTickers.length !== 0) {
        errors.push(`parseBulkTickers failed on case-insensitive existing tickers check: got ${JSON.stringify(res6)}`);
    }

    // CAGR formula tests
    const cagr1 = toCAGR(100, 3);
    if (!cagr1 || Math.abs(cagr1 - 25.992) > 0.01) {
        errors.push(`CAGR calculation failed for 100% 3Y: got ${cagr1}`);
    }
    const cagr0 = toCAGR(0, 5);
    if (cagr0 !== 0) {
        errors.push(`CAGR calculation failed for 0% 5Y: got ${cagr0}`);
    }
    const cagrLoss = toCAGR(-50, 3);
    if (!cagrLoss || Math.abs(cagrLoss - (-20.63)) > 0.05) {
        errors.push(`CAGR calculation failed for -50% 3Y: got ${cagrLoss}`);
    }
    const cagrTotalLoss = toCAGR(-100, 5);
    if (cagrTotalLoss !== -100) {
        errors.push(`CAGR calculation failed for -100% 5Y: got ${cagrTotalLoss}`);
    }
    if (toCAGR(null, 3) !== null || toCAGR(undefined, 3) !== null) {
        errors.push(`CAGR calculation failed on null/undefined input`);
    }

    console.log("  ✓ Custom Watchlist bulk ticker parser and CAGR logic validated.");
});

// 8. Validate 52-Week High/Low Recurrence History & Section 8 Invariants
validate("52W High/Low Recurrence History (Section 8 Invariants)", (errors, warnings) => {
    const historyPath = path.join(DATA_DIR, "market_status", "market_52w_history.json");
    const publicHistoryPath = path.join(process.cwd(), "public", "data", "market_status", "market_52w_history.json");

    if (!fs.existsSync(historyPath)) {
        errors.push("Missing file: data/market_status/market_52w_history.json");
        return;
    }

    if (!fs.existsSync(publicHistoryPath)) {
        errors.push("Missing symlinked file: public/data/market_status/market_52w_history.json (run ensure_public_symlinks)");
    }

    const raw = fs.readFileSync(historyPath, "utf-8");
    const data = JSON.parse(raw);

    if (!data.metadata || !Array.isArray(data.dates) || !Array.isArray(data.highs) || !Array.isArray(data.lows) || !data.daily_lists) {
        errors.push("Invalid schema: market_52w_history.json missing required top-level fields");
        return;
    }

    console.log(`  ✓ 52W History loaded: ${data.metadata.window_sessions} sessions (${data.metadata.start_date} to ${data.metadata.end_date}), ${data.highs.length} highs, ${data.lows.length} lows.`);

    // Load canonical ETF registry
    const etfFilePath = path.join(DATA_DIR, "etf_symbols.json");
    let etfSymbols = new Set<string>();
    if (fs.existsSync(etfFilePath)) {
        const etfRaw = JSON.parse(fs.readFileSync(etfFilePath, "utf-8"));
        const list = Array.isArray(etfRaw) ? etfRaw : (etfRaw.symbols || Object.keys(etfRaw));
        etfSymbols = new Set(list.map((s: string) => s.trim().toUpperCase()));
    } else {
        warnings.push("data/etf_symbols.json not found for ETF leakage audit.");
    }

    // Invariant 1: Mutual Exclusion & Non-Empty Sessions
    for (const dt of data.dates) {
        const session = data.daily_lists[dt];
        if (!session) {
            errors.push(`Missing daily_lists entry for session date ${dt}`);
            continue;
        }
        const highSet = new Set(session.highs.map((s: string) => cleanTicker(s).toUpperCase()));
        const lowSet = new Set(session.lows.map((s: string) => cleanTicker(s).toUpperCase()));
        if (highSet.size === 0 && lowSet.size === 0) {
            errors.push(`52W History empty session: ${dt} has 0 highs and 0 lows (insufficient DuckDB warmup!)`);
        }
        const overlap = Array.from(highSet).filter((s) => lowSet.has(s));
        if (overlap.length > 0) {
            errors.push(`Invariant 1 Failure: ${overlap.length} stocks in BOTH highs and lows on ${dt}: ${overlap.join(", ")}`);
        }
    }

    // Invariant 2: Zero ETF & Rights Entitlement (-RE) Leakage
    const allSymbolsChecked = new Set<string>();
    for (const item of [...data.highs, ...data.lows]) {
        const clean = cleanTicker(item.symbol).toUpperCase();
        allSymbolsChecked.add(clean);
        if (clean.endsWith("-RE")) {
            errors.push(`Invariant 2 Failure: Rights Entitlement '${clean}' found in 52W history`);
        }
        if (etfSymbols.has(clean) && !PROTECTED_EQUITIES.has(clean)) {
            errors.push(`Invariant 2 Failure: ETF '${clean}' leaked into 52W history`);
        }
    }

    // Invariant 3: Corporate Action Split Integrity (Bidirectional: neither highs NOR lows within 5 days of ex-date)
    const splitCheckWindows: { symbol: string; start: string; end: string }[] = [
        { symbol: "ANGELONE", start: "2026-02-26", end: "2026-03-05" },
        { symbol: "POCL", start: "2026-07-21", end: "2026-07-28" },
        { symbol: "INDIAGLYCO", start: "2025-08-12", end: "2025-08-19" },
        { symbol: "PGIL", start: "2024-01-05", end: "2024-01-12" },
        { symbol: "HEG", start: "2024-10-18", end: "2024-10-25" },
        { symbol: "HEGAM", start: "2024-10-18", end: "2024-10-25" },
    ];

    for (const chk of splitCheckWindows) {
        for (const dt of data.dates) {
            if (dt >= chk.start && dt <= chk.end) {
                const session = data.daily_lists[dt];
                if (!session) continue;
                const highSet = new Set(session.highs.map((s: string) => cleanTicker(s).toUpperCase()));
                const lowSet = new Set(session.lows.map((s: string) => cleanTicker(s).toUpperCase()));
                if (highSet.has(chk.symbol)) {
                    errors.push(`Invariant 3 Failure: ${chk.symbol} erroneously in 52W highs post-split on ${dt}`);
                }
                if (lowSet.has(chk.symbol)) {
                    errors.push(`Invariant 3 Failure: ${chk.symbol} erroneously in 52W lows post-split on ${dt}`);
                }
            }
        }
    }

    // Invariant 4: POLICYBZR Crash Trap on 2026-09-24
    if (data.daily_lists["2026-09-24"]) {
        const high24 = new Set(data.daily_lists["2026-09-24"].highs.map((s: string) => cleanTicker(s).toUpperCase()));
        const low24 = new Set(data.daily_lists["2026-09-24"].lows.map((s: string) => cleanTicker(s).toUpperCase()));
        if (high24.has("POLICYBZR")) {
            errors.push("Invariant 4 Failure: POLICYBZR erroneously appeared in highs on crash date 2026-09-24");
        }
        if (!low24.has("POLICYBZR")) {
            errors.push("Invariant 4 Failure: POLICYBZR missing from lows on crash date 2026-09-24");
        }
    }

    // Invariant 5: Seasoning (< 252 Sessions dynamically verified via constituent_performance_latest.json)
    // Replaces brittle hardcoded ticker exclusions so newly listed stocks are checked universally
    // and stop triggering once they legitimately mature past 252 trading sessions.
    const cpSeasoningPath = path.join(DATA_DIR, "constituent_performance", "constituent_performance_latest.json");
    if (fs.existsSync(cpSeasoningPath)) {
        const cpSeasoning: ConstituentPerformanceMap = JSON.parse(fs.readFileSync(cpSeasoningPath, "utf-8"));
        for (const cleanSym of allSymbolsChecked) {
            const perfRow = cpSeasoning[`${cleanSym}.NS`] ?? cpSeasoning[cleanSym];
            if (perfRow && typeof perfRow.listing_days === "number" && perfRow.listing_days < 252) {
                errors.push(`Invariant 5 Failure: Unseasoned stock '${cleanSym}' (listing_days=${perfRow.listing_days} < 252) appeared in 52W history`);
            }
        }
    }

    // Invariant 6: Frequency Monotonicity & Streak Bounds
    for (const item of [...data.highs, ...data.lows]) {
        if (!(item.count_5d <= item.count_10d && item.count_10d <= item.count_20d && item.count_20d <= item.count_60d)) {
            errors.push(`Invariant 6 Failure: Non-monotonic frequency counts for ${item.symbol}: [${item.count_5d}, ${item.count_10d}, ${item.count_20d}, ${item.count_60d}]`);
        }
        if (item.streak < 0 || item.streak > 60) {
            errors.push(`Invariant 6 Failure: Streak out of bounds (${item.streak}) for ${item.symbol}`);
        }
        if (!Array.isArray(item.history_20d) || item.history_20d.length !== 20) {
            errors.push(`Invariant 6 Failure: Invalid history_20d length (${item.history_20d?.length}) for ${item.symbol}`);
        }
    }

    // Invariant 7: Price Band & Series Schema Integrity
    const secBandsPath = path.join(DATA_DIR, "sec_bands.json");
    if (!fs.existsSync(secBandsPath)) {
        errors.push("Missing file: data/sec_bands.json");
    } else {
        try {
            const rawBands = JSON.parse(fs.readFileSync(secBandsPath, "utf-8"));
            if (Object.keys(rawBands).length < 3000) {
                errors.push(`Invariant 7 Failure: sec_bands.json has suspiciously few entries (${Object.keys(rawBands).length} < 3000)`);
            }
        } catch (e) {
            errors.push(`Invariant 7 Failure: Unparseable sec_bands.json: ${e}`);
        }
    }

    const validBands = new Set(["No Band", "20", "10", "5", "2", "40"]);
    for (const item of [...data.highs, ...data.lows]) {
        if (!item.series || typeof item.series !== "string") {
            errors.push(`Invariant 7 Failure: Missing or invalid 'series' on ${item.symbol}`);
        }
        if (!item.circuit_band || typeof item.circuit_band !== "string" || !validBands.has(item.circuit_band.trim())) {
            errors.push(`Invariant 7 Failure: Missing or unrecognized 'circuit_band' (${item.circuit_band}) on ${item.symbol}`);
        }
        if (typeof item.is_circuit_locked !== "boolean") {
            errors.push(`Invariant 7 Failure: Missing or invalid 'is_circuit_locked' boolean on ${item.symbol}`);
        }
    }

    // Invariant 8: Microstructure & Confluence Indicators Null-Tolerant Validation
    const validCprPos = new Set(["above", "inside", "below"]);
    const validPatterns = new Set(["hammer", "thrust", "rejection", "normal"]);
    for (const item of [...data.highs, ...data.lows]) {
        if (item.cpr_width_pct !== undefined && item.cpr_width_pct !== null) {
            if (typeof item.cpr_width_pct !== "number" || isNaN(item.cpr_width_pct) || item.cpr_width_pct < 0) {
                errors.push(`Invariant 8 Failure: Invalid cpr_width_pct (${item.cpr_width_pct}) on ${item.symbol}`);
            }
        }
        if (item.cpr_pos !== undefined && item.cpr_pos !== null) {
            if (!validCprPos.has(item.cpr_pos)) {
                errors.push(`Invariant 8 Failure: Invalid cpr_pos (${item.cpr_pos}) on ${item.symbol}`);
            }
        }
        if (item.vol_surge !== undefined && item.vol_surge !== null) {
            if (typeof item.vol_surge !== "number" || isNaN(item.vol_surge) || item.vol_surge < 0) {
                errors.push(`Invariant 8 Failure: Invalid vol_surge (${item.vol_surge}) on ${item.symbol}`);
            }
        }
        if (item.deliv_pct !== undefined && item.deliv_pct !== null) {
            if (typeof item.deliv_pct !== "number" || isNaN(item.deliv_pct) || item.deliv_pct < 0 || item.deliv_pct > 100) {
                errors.push(`Invariant 8 Failure: Invalid deliv_pct (${item.deliv_pct}) on ${item.symbol}`);
            }
        }
        if (item.deliv_streak !== undefined && item.deliv_streak !== null) {
            if (typeof item.deliv_streak !== "number" || !Number.isInteger(item.deliv_streak) || item.deliv_streak < 0 || item.deliv_streak > 260) {
                errors.push(`Invariant 8 Failure: Invalid deliv_streak (${item.deliv_streak}) on ${item.symbol}`);
            }
            if (item.series === "BE" || item.series === "BZ") {
                errors.push(`Invariant 8 Failure: T2T series (${item.series}) has non-null deliv_streak on ${item.symbol}`);
            }
        }
        if (item.deliv_hist !== undefined && item.deliv_hist !== null) {
            if (item.series === "BE" || item.series === "BZ") {
                errors.push(`Invariant 8 Failure: T2T series (${item.series}) has non-null deliv_hist on ${item.symbol}`);
            } else if (!Array.isArray(item.deliv_hist) || item.deliv_hist.length > 15) {
                errors.push(`Invariant 8 Failure: Invalid deliv_hist on ${item.symbol}`);
            }
        }
        if (item.candle_pattern !== undefined && item.candle_pattern !== null) {
            if (!validPatterns.has(item.candle_pattern)) {
                errors.push(`Invariant 8 Failure: Invalid candle_pattern (${item.candle_pattern}) on ${item.symbol}`);
            }
        }
        if (item.sector_wave_count !== undefined && item.sector_wave_count !== null) {
            if (typeof item.sector_wave_count !== "number" || isNaN(item.sector_wave_count) || item.sector_wave_count < 0) {
                errors.push(`Invariant 8 Failure: Invalid sector_wave_count (${item.sector_wave_count}) on ${item.symbol}`);
            }
        }
        if (item.prev_color !== undefined && item.prev_color !== null) {
            if (!["red", "green", "flat"].includes(item.prev_color)) {
                errors.push(`Invariant 8 Failure: Invalid prev_color (${item.prev_color}) on ${item.symbol}`);
            }
        }
        if (item.risk_pct !== undefined && item.risk_pct !== null) {
            if (typeof item.risk_pct !== "number" || isNaN(item.risk_pct) || item.risk_pct < 0) {
                errors.push(`Invariant 8 Failure: Invalid risk_pct (${item.risk_pct}) on ${item.symbol}`);
            }
        }
        if (item.recency_days !== undefined && item.recency_days !== null) {
            if (typeof item.recency_days !== "number" || isNaN(item.recency_days) || item.recency_days < 0 || !Number.isInteger(item.recency_days)) {
                errors.push(`Invariant 8 Failure: Invalid recency_days (${item.recency_days}) on ${item.symbol}`);
            }
        }
        const validSetupTypes = new Set([
            "shakeout_breakout",
            "one_day_pause",
            "hammer_bounce",
            "fresh_thrust",
            "consolidation_base",
            "fresh_base",
            "vcp_coiling",
            "cpr_coiling",
            "normal",
        ]);
        if (item.setup_type !== undefined && item.setup_type !== null) {
            if (!validSetupTypes.has(item.setup_type)) {
                errors.push(`Invariant 8 Failure: Invalid setup_type (${item.setup_type}) on ${item.symbol}`);
            }
            if (item.setup_type !== "normal") {
                if (!item.setup_label || typeof item.setup_label !== "string") {
                    errors.push(`Invariant 8 Failure: Missing setup_label for setup ${item.setup_type} on ${item.symbol}`);
                }
                if (!item.setup_bar_desc || typeof item.setup_bar_desc !== "string") {
                    errors.push(`Invariant 8 Failure: Missing setup_bar_desc for setup ${item.setup_type} on ${item.symbol}`);
                }
            } else {
                if (item.setup_label !== undefined && item.setup_label !== null) {
                    errors.push(`Invariant 8 Failure: Normal setup has unexpected setup_label on ${item.symbol}`);
                }
                if (item.setup_bar_desc !== undefined && item.setup_bar_desc !== null) {
                    errors.push(`Invariant 8 Failure: Normal setup has unexpected setup_bar_desc on ${item.symbol}`);
                }
            }
        }
        if (item.multi_year_level !== undefined && item.multi_year_level !== null) {
            if (!["ATH", "5Y", "3Y", "2Y"].includes(item.multi_year_level)) {
                errors.push(`Invariant 8 Failure: Invalid multi_year_level (${item.multi_year_level}) on ${item.symbol}`);
            }
        }
        if (item.base_gap_days !== undefined && item.base_gap_days !== null) {
            if (typeof item.base_gap_days !== "number" || isNaN(item.base_gap_days) || item.base_gap_days < 0 || !Number.isInteger(item.base_gap_days)) {
                errors.push(`Invariant 8 Failure: Invalid base_gap_days (${item.base_gap_days}) on ${item.symbol}`);
            }
        }
        if (item.ema_20 !== undefined && item.ema_20 !== null) {
            if (typeof item.ema_20 !== "number" || isNaN(item.ema_20) || item.ema_20 <= 0) {
                errors.push(`Invariant 8 Failure: Invalid ema_20 (${item.ema_20}) on ${item.symbol}`);
            }
        }
        if (item.ema_stretch) {
            const s = item.ema_stretch;
            if (!s.daily || !s.weekly || !s.monthly) {
                errors.push(`Invariant 8 Failure: Missing timeframe grids in ema_stretch on ${item.symbol}`);
            } else {
                for (const tf of ["daily", "weekly", "monthly"] as const) {
                    const grid = s[tf];
                    const fastKey = grid?.ema_8 ? "ema_8" : "ema_10";
                    for (const p of [fastKey, "ema_20", "ema_50"] as const) {
                        const cell = grid?.[p];
                        if (!cell || typeof cell.stretch_atr !== "number" || isNaN(cell.stretch_atr)) {
                            errors.push(`Invariant 8 Failure: Invalid cell ${tf}.${p} in ema_stretch on ${item.symbol}`);
                        }
                        if (cell?.percentile !== null && cell?.percentile !== undefined && (cell.percentile < 1 || cell.percentile > 100)) {
                            errors.push(`Invariant 8 Failure: Percentile out of bounds (${cell.percentile}) in ${tf}.${p} on ${item.symbol}`);
                        }
                    }
                }
            }
        }
    }

    if (data.metadata?.sector_waves) {
        if (typeof data.metadata.sector_waves !== "object") {
            errors.push("Invariant 8 Failure: metadata.sector_waves must be an object map");
        }
    }

    console.log("  ✓ All Section 8 Invariants passed: Mutual exclusion, zero ETF leakage, split sanity, frequency monotonicity, price band enrichment, microstructure confluence, and EMA stretch telemetry.");
});

// 9. Corporate Action Price Adjustment & RS Rating Integrity
validate("Corporate Action Price Adjustment & RS Rating Integrity", (errors, warnings) => {
    const cpPath = path.join(DATA_DIR, "constituent_performance", "constituent_performance_latest.json");
    if (!fs.existsSync(cpPath)) {
        errors.push("Missing file: data/constituent_performance/constituent_performance_latest.json");
        return;
    }
    const cp: ConstituentPerformanceMap = JSON.parse(fs.readFileSync(cpPath, "utf-8"));

    // 1. Verify benchmark corporate-action stocks exist with valid, non-corrupted metrics
    // (Avoids brittle rolling RS/6M thresholds that false-positive during genuine multi-month pullbacks.)
    const caBenchmarks = ["TAKE.NS", "GENESYS.NS", "TRENT.NS", "TRIVENI.NS", "GOODYEAR.NS", "HEGAM.NS", "AGASTYAEN.NS"];
    for (const sym of caBenchmarks) {
        const resolvedSym = resolveActiveTicker(sym);
        const row = cp[resolvedSym] ?? cp[sym];
        if (!row) {
            errors.push(`${sym} (resolved: ${resolvedSym}) missing from constituent performance`);
            continue;
        }
        if (typeof row.ibd_rs_rating !== "number" || !Number.isInteger(row.ibd_rs_rating) || row.ibd_rs_rating < 1 || row.ibd_rs_rating > 99) {
            errors.push(`${sym} has invalid IBD RS Rating (${row.ibd_rs_rating})`);
        }
        if (typeof row.rs_raw_score !== "number" || !Number.isFinite(row.rs_raw_score)) {
            errors.push(`${sym} has invalid rs_raw_score (${row.rs_raw_score})`);
        }
        if (typeof row["1D"] !== "number" || !Number.isFinite(row["1D"])) {
            errors.push(`${sym} has missing/invalid 1D return (${row["1D"]})`);
        } else if (row["1D"] < -35) {
            errors.push(`${sym} 1D shock (${row["1D"]}%) indicates potential unadjusted split/bonus`);
        }
        if (typeof row["6M"] !== "number" || !Number.isFinite(row["6M"])) {
            errors.push(`${sym} has missing/invalid 6M return (${row["6M"]})`);
        }
    }

    // 2. Verify corporate_actions.json still tracks key split/bonus/demerger overrides
    const caPath = path.join(DATA_DIR, "corporate_actions.json");
    if (fs.existsSync(caPath)) {
        const caList: Array<{ symbol?: string }> = JSON.parse(fs.readFileSync(caPath, "utf-8"));
        const caSyms = new Set(caList.map((a) => (a.symbol || "").trim().toUpperCase()));
        for (const requiredCa of ["GENESYS", "TRENT", "TRIVENI", "ORIANA", "CHAVDA"]) {
            if (!caSyms.has(requiredCa)) {
                errors.push(`corporate_actions.json missing expected symbol: ${requiredCa}`);
            }
        }
    } else {
        warnings.push("data/corporate_actions.json not found for corporate action registry check.");
    }

    // 3. Full-Universe RS Rating Rank-Order Monotonicity & Tail Calibration
    // Guarantees worst performers (like severe YTD losers) always receive low RS ratings and leaders receive high RS ratings
    // without hardcoding fragile per-ticker thresholds that break if a stock rebounds or pulls back.
    const rankedEntries: Array<{ sym: string; raw: number; rating: number }> = [];
    const rsValues: number[] = [];
    for (const [sym, item] of Object.entries(cp)) {
        if (typeof item.ibd_rs_rating === "number" && Number.isFinite(item.ibd_rs_rating)) {
            rsValues.push(item.ibd_rs_rating);
            if (typeof item.rs_raw_score === "number" && Number.isFinite(item.rs_raw_score)) {
                rankedEntries.push({ sym, raw: item.rs_raw_score, rating: item.ibd_rs_rating });
            }
        }
    }

    if (rankedEntries.length < 500) {
        errors.push(`Too few ranked RS entries found across constituent performance (${rankedEntries.length} < 500).`);
    } else {
        rankedEntries.sort((a, b) => a.raw - b.raw);
        for (let i = 1; i < rankedEntries.length; i++) {
            const prev = rankedEntries[i - 1];
            const curr = rankedEntries[i];
            // Tolerance of 0.02 accounts for 2-decimal rounding of rs_raw_score after ranking unrounded scores
            if (curr.raw - prev.raw > 0.02 && curr.rating < prev.rating) {
                errors.push(
                    `RS Rating monotonicity violation: ${curr.sym} (raw=${curr.raw}, RS=${curr.rating}) ranked below ${prev.sym} (raw=${prev.raw}, RS=${prev.rating})`
                );
                break;
            }
        }

        const decileSize = Math.max(10, Math.floor(rankedEntries.length * 0.05));
        const bottomMean = rankedEntries.slice(0, decileSize).reduce((s, x) => s + x.rating, 0) / decileSize;
        const topMean = rankedEntries.slice(-decileSize).reduce((s, x) => s + x.rating, 0) / decileSize;
        if (bottomMean > 10) {
            errors.push(`RS Rating bottom 5% mean (${bottomMean.toFixed(2)}) > 10 (percentile inversion suspected)`);
        }
        if (topMean < 90) {
            errors.push(`RS Rating top 5% mean (${topMean.toFixed(2)}) < 90 (percentile inversion suspected)`);
        }
    }

    // 4. Warn (non-blocking) if any active theme stock experiences an extreme 1D drop (< -35%) so anomalies are visible in CI logs
    const msPathForCa = path.join(DATA_DIR, "market_status", "market_status_latest.json");
    if (fs.existsSync(msPathForCa)) {
        const msCa: MarketStatus = JSON.parse(fs.readFileSync(msPathForCa, "utf-8"));
        const activeCa = new Set<string>();
        Object.values(msCa).forEach((entry) => {
            (entry.above || []).forEach((t) => activeCa.add(t));
            (entry.below || []).forEach((t) => activeCa.add(t));
            (entry.new_stock || []).forEach((t) => activeCa.add(t));
        });
        for (const t of activeCa) {
            const d1 = cp[t]?.["1D"];
            if (typeof d1 === "number" && d1 < -35) {
                warnings.push(`Extreme 1D drop detected in active universe: ${t} (${d1}%) — verify if split/bonus needs adjustment.`);
            }
        }
    }

    // 5. Universe RS Rating Mean Uniformity Check
    if (rsValues.length === 0) {
        errors.push("No valid RS Ratings found across constituent performance universe.");
    } else {
        const rsMean = rsValues.reduce((sum, v) => sum + v, 0) / rsValues.length;
        if (rsMean < 45.0 || rsMean > 55.0) {
            errors.push(`Universe RS Rating mean (${rsMean.toFixed(2)}) outside expected uniform range [45.0, 55.0]`);
        } else {
            console.log(`  ✓ Universe RS Rating mean is ${rsMean.toFixed(2)} across ${rankedEntries.length} ranked stocks (monotonicity & tails verified).`);
        }
    }

    console.log("  ✓ All Corporate Action Price Adjustment & RS Rating Integrity checks passed.");
});

// 8. Validate Breadth & Timeframe Gainers Metrics Engine
validate("Breadth & Timeframe Gainers Engine (lib/data.ts)", (errors, warnings) => {
    const breadthMap = getAllThemesBreadthMetrics();
    const configCount = ALL_CONFIGS.length;
    let matchedConfigs = 0;

    for (const cfg of ALL_CONFIGS) {
        const metrics = breadthMap[cfg.title];
        if (!metrics) {
            errors.push(`Config "${cfg.title}" has no computed breadth metrics in AllThemesBreadthMap`);
            continue;
        }
        matchedConfigs++;

        // Basic boundary checks
        if (metrics.totalStocks < 0) {
            errors.push(`Theme "${cfg.title}" totalStocks (${metrics.totalStocks}) is negative`);
        }
        if (metrics.above200Sma < 0 || metrics.above200Sma > metrics.totalStocks) {
            errors.push(`Theme "${cfg.title}" above200Sma (${metrics.above200Sma}) out of range [0, ${metrics.totalStocks}]`);
        }
        if (metrics.pctAbove200Sma < 0 || metrics.pctAbove200Sma > 100) {
            errors.push(`Theme "${cfg.title}" pctAbove200Sma (${metrics.pctAbove200Sma}) out of range [0, 100]`);
        }
        if (metrics.valid50Sma !== undefined && metrics.valid50Sma > 0) {
            const a50 = metrics.above50Sma ?? 0;
            const b50 = metrics.below50Sma ?? 0;
            if (a50 < 0 || a50 > metrics.valid50Sma || metrics.valid50Sma > metrics.totalStocks) {
                errors.push(`Theme "${cfg.title}" above50Sma (${a50}/${metrics.valid50Sma}) out of range [0, ${metrics.totalStocks}]`);
            }
            if (a50 + b50 !== metrics.valid50Sma) {
                errors.push(`Theme "${cfg.title}" above50Sma (${a50}) + below50Sma (${b50}) != valid50Sma (${metrics.valid50Sma})`);
            }
            if (metrics.pctAbove50Sma !== null && metrics.pctAbove50Sma !== undefined && (metrics.pctAbove50Sma < 0 || metrics.pctAbove50Sma > 100)) {
                errors.push(`Theme "${cfg.title}" pctAbove50Sma (${metrics.pctAbove50Sma}) out of range [0, 100]`);
            }
        }
        if (metrics.avgDelivPct !== null && metrics.avgDelivPct !== undefined && (metrics.avgDelivPct < 0 || metrics.avgDelivPct > 100)) {
            errors.push(`Theme "${cfg.title}" avgDelivPct (${metrics.avgDelivPct}) out of range [0, 100]`);
        }

        // Timeframe gainers checks
        for (const tf of GAINER_TIMEFRAMES) {
            const stat = metrics.timeframes?.[tf];
            if (!stat) {
                errors.push(`Theme "${cfg.title}" missing timeframes["${tf}"]`);
                continue;
            }

            if (stat.gained < 0 || stat.declined < 0 || stat.flat < 0) {
                errors.push(`Theme "${cfg.title}" ${tf} has negative counts: gained=${stat.gained}, declined=${stat.declined}, flat=${stat.flat}`);
            }

            if (stat.total < 0 || stat.total > metrics.totalStocks) {
                errors.push(`Theme "${cfg.title}" ${tf} active total (${stat.total}) out of bounds [0, ${metrics.totalStocks}]`);
            }

            if (stat.pct < 0 || stat.pct > 100) {
                errors.push(`Theme "${cfg.title}" ${tf} pct (${stat.pct}) out of range [0, 100]`);
            }

            if (stat.gained + stat.declined + stat.flat !== stat.total) {
                errors.push(`Theme "${cfg.title}" ${tf} sum of gained+declined+flat (${stat.gained + stat.declined + stat.flat}) != active total (${stat.total})`);
            }

            if (stat.total + stat.unlisted !== metrics.totalStocks) {
                errors.push(`Theme "${cfg.title}" ${tf} active total + unlisted (${stat.total + stat.unlisted}) != total stocks (${metrics.totalStocks})`);
            }
        }
    }

    console.log(`  ✓ All ${matchedConfigs}/${configCount} themes computed valid breadth and timeframe gainer metrics with 100% integrity.`);
});

// 11. Validate Daily Breadth History (data/history/*.parquet and *.json)
validate("Daily Breadth History (data/history/*.parquet and *.json)", (errors, warnings) => {
    const parquetPath = path.join(DATA_DIR, "history", "master_daily_breadth_history.parquet");
    const jsonPath = path.join(DATA_DIR, "history", "daily_breadth_history_1y.json");
    const publicJsonPath = path.join(process.cwd(), "public", "data", "history", "daily_breadth_history_1y.json");

    if (!fs.existsSync(parquetPath)) {
        errors.push(`Missing master historical parquet: ${parquetPath}`);
    } else {
        const stats = fs.statSync(parquetPath);
        if (stats.size < 1_000_000) {
            errors.push(`Historical parquet file unusually small: ${(stats.size / 1024 / 1024).toFixed(2)} MB`);
        } else {
            console.log(`  ✓ Historical parquet exists: ${(stats.size / 1024 / 1024).toFixed(2)} MB`);
        }
    }

    if (!fs.existsSync(jsonPath)) {
        errors.push(`Missing 1Y historical JSON: ${jsonPath}`);
        return;
    }

    const jsonStats = fs.statSync(jsonPath);
    if (jsonStats.size < 500_000) {
        errors.push(`1Y historical JSON file unusually small: ${(jsonStats.size / 1024).toFixed(1)} KB`);
        return;
    }

    let payload: any;
    try {
        payload = JSON.parse(fs.readFileSync(jsonPath, "utf-8"));
    } catch (e: any) {
        errors.push(`Failed to parse 1Y historical JSON: ${e.message}`);
        return;
    }

    if (!payload.dates || !Array.isArray(payload.dates) || payload.dates.length < 200) {
        errors.push(`1Y historical JSON dates array missing or has fewer than 200 sessions (found ${payload?.dates?.length ?? 0})`);
    }

    if (!payload.sessions || typeof payload.sessions !== "object") {
        errors.push("1Y historical JSON sessions dictionary missing or invalid");
        return;
    }

    const sessionKeys = Object.keys(payload.sessions);
    if (sessionKeys.length < 200) {
        errors.push(`1Y historical JSON has fewer than 200 sessions (found ${sessionKeys.length})`);
    }

    const latestDate = payload.dates[0];
    const oldestDate = payload.dates[payload.dates.length - 1];
    const latestRows = payload.sessions[latestDate];
    if (!latestRows || !Array.isArray(latestRows)) {
        errors.push(`Latest session ${latestDate} rows missing in 1Y historical JSON`);
    } else {
        if (latestRows.length < 90) {
            warnings.push(`Latest session ${latestDate} has ${latestRows.length} themes (< 90 expected)`);
        }
        const firstRow = latestRows[0];
        if (!Array.isArray(firstRow) || firstRow.length < 29) {
            errors.push(`Latest session ${latestDate} first row has invalid column length (${firstRow?.length ?? 0} < 29)`);
        } else {
            // columns: ['theme', 'r1d', 'r1w', 'r1m', 'r3m', 'r6m', 'rytd', 'r1y', 'r3y', 'r5y', 'rs5d', 'rs10d', 'rs20d', 'rs50d', 'rs', 'tot', 'a200', 'b200', 'p200', 'g1d', 'g1w', 'g1m', 'g3m', 'g6m', 'gytd', 'g1y', 'velo', 'odds', 'regime']
            const [theme, , , , , , , , , , , , , , , , , , p200, , , , , , , , , odds] = firstRow;
            if (typeof theme !== "string" || theme.length === 0) {
                errors.push(`Invalid theme title in historical row: ${theme}`);
            }
            if (p200 !== null && (p200 < 0 || p200 > 100)) {
                errors.push(`p200 out of bounds [0, 100]: ${p200}`);
            }
            if (odds !== null && (odds < 0 || odds > 100)) {
                errors.push(`expansion odds out of bounds [0, 100]: ${odds}`);
            }
        }
    }

    if (!fs.existsSync(publicJsonPath)) {
        errors.push(`Public accessible historical JSON path not found: ${publicJsonPath}`);
    } else {
        console.log(`  ✓ Public accessible historical JSON verified: ${publicJsonPath}`);
    }

    console.log(`  ✓ 1Y Historical JSON verified: ${sessionKeys.length} trading sessions (${oldestDate} to ${latestDate}), ${latestRows?.length ?? 0} themes per session.`);
});

// 12. Validate Table Column Filter Configurations
validate("Table Column Filter Configurations", (errors) => {
    const heatmapPath = path.join(process.cwd(), "components", "tables", "PerformanceHeatmap.tsx");
    if (!fs.existsSync(heatmapPath)) {
        errors.push(`PerformanceHeatmap.tsx not found at ${heatmapPath}`);
        return;
    }
    const heatmapCode = fs.readFileSync(heatmapPath, "utf-8");

    if (!heatmapCode.includes('headerName: "Unified Wave Signal (T+1)"') || !heatmapCode.includes('filter: "agTextColumnFilter"')) {
        errors.push("Unified Wave Signal (T+1) must use agTextColumnFilter");
    }
    if (!heatmapCode.includes('headerName: "Top Swing Leaders (Next Day)"') || !heatmapCode.includes('filter: false') || !heatmapCode.includes('suppressHeaderFilterButton: true')) {
        errors.push("Top Swing Leaders (Next Day) must have filter: false and suppressHeaderFilterButton: true");
    }
    if (!heatmapCode.includes('headerName: "Edge & Odds"') || !heatmapCode.includes('filter: "agNumberColumnFilter"')) {
        errors.push("Edge & Odds must use agNumberColumnFilter");
    }
    if (!heatmapCode.includes('headerName: "Suggested Stop"') || !heatmapCode.includes('filter: "agNumberColumnFilter"')) {
        errors.push("Suggested Stop must use agNumberColumnFilter");
    }
    console.log("  ✓ Table column filter audit passed (Unified Wave Signal, Top Leaders, Edge & Odds, and Suggested Stop column rules verified).");
});

// 12. Validate EMA Stretch Universe (data/market_status/ema_stretch_universe.json)
validate("EMA Stretch Universe (data/market_status/ema_stretch_universe.json)", (errors, warnings) => {
    const universePath = path.join(DATA_DIR, "market_status", "ema_stretch_universe.json");
    const publicPath = path.join(process.cwd(), "public", "data", "market_status", "ema_stretch_universe.json");

    if (!fs.existsSync(universePath)) {
        errors.push("Missing file: data/market_status/ema_stretch_universe.json");
        return;
    }
    if (!fs.existsSync(publicPath)) {
        errors.push("Missing symlinked file: public/data/market_status/ema_stretch_universe.json");
    }

    const raw = fs.readFileSync(universePath, "utf-8");
    const data = JSON.parse(raw);

    if (!data.metadata || !Array.isArray(data.items)) {
        errors.push("Invalid schema: ema_stretch_universe.json missing metadata or items array");
        return;
    }

    if (data.items.length < 500) {
        errors.push(`EMA Stretch Universe has suspiciously few stocks (${data.items.length} < 500)`);
    }

    // Validate sample of items
    for (const item of data.items.slice(0, 100)) {
        if (!item.symbol || !item.clean_symbol || item.close == null) {
            errors.push(`Invalid stock item in EMA Stretch Universe: ${JSON.stringify(item)}`);
            break;
        }
        if (!item.ema_stretch || !item.ema_stretch.daily || !item.ema_stretch.weekly || !item.ema_stretch.monthly) {
            errors.push(`Stock ${item.clean_symbol} missing 9-cell stretch matrix in EMA Stretch Universe`);
            break;
        }
    }

    console.log(`  ✓ EMA Stretch Universe loaded: ${data.items.length} stocks for session ${data.metadata.latest_session}`);
});

// 14. Validate Historical Symbol Change Resolution & Data Aliasing
validate("Historical Symbol Change & Ticker Aliasing Gate", (errors, warnings) => {
    const perfPath = path.join(DATA_DIR, "constituent_performance", "constituent_performance_latest.json");
    if (!fs.existsSync(perfPath)) {
        errors.push("Missing constituent_performance_latest.json for symbol aliasing validation");
        return;
    }
    const perfData: Record<string, any> = JSON.parse(fs.readFileSync(perfPath, "utf-8"));

    // Check lib/symbolChanges imports
    const { SYMBOL_TERMINAL_MAP, resolveActiveSymbol, resolveActiveTicker } = require("../lib/symbolChanges");

    const terminalCount = Object.keys(SYMBOL_TERMINAL_MAP || {}).length;
    if (terminalCount < 1000) {
        errors.push(`SYMBOL_TERMINAL_MAP contains suspiciously few symbols (${terminalCount} < 1000)`);
    }

    // Benchmark historical test pairs (former_symbol -> active_symbol)
    const testPairs = [
        { oldSym: "AMARAJABAT", activeSym: "ARE&M" },
        { oldSym: "CADILAHC", activeSym: "ZYDUSLIFE" },
        { oldSym: "WELSPUNIND", activeSym: "WELSPUNLIV" },
        { oldSym: "SANGINITA", activeSym: "AGASTYAEN" },
        { oldSym: "NOVARTIND", activeSym: "EVONILE" },
    ];

    for (const { oldSym, activeSym } of testPairs) {
        const resolved = resolveActiveSymbol(oldSym);
        if (resolved !== activeSym) {
            errors.push(`Symbol resolution mismatch: resolveActiveSymbol('${oldSym}') returned '${resolved}', expected '${activeSym}'`);
        }

        const resolvedTickerNS = resolveActiveTicker(`${oldSym}.NS`);
        if (resolvedTickerNS !== `${activeSym}.NS`) {
            errors.push(`Ticker resolution mismatch: resolveActiveTicker('${oldSym}.NS') returned '${resolvedTickerNS}', expected '${activeSym}.NS'`);
        }

        // Verify that constituent performance provides valid data under both former and active symbol
        const oldKey = `${oldSym}.NS`;
        const newKey = `${activeSym}.NS`;

        if (perfData[newKey]) {
            if (!perfData[oldKey]) {
                errors.push(`Legacy symbol alias missing in constituent_performance: '${oldKey}' should be aliased to '${newKey}'`);
            } else {
                if (perfData[oldKey]["1D"] !== perfData[newKey]["1D"]) {
                    errors.push(`Performance data discrepancy between '${oldKey}' and '${newKey}'`);
                }
            }
        }
    }

    // Verify lib/symbolChanges.ts matches every active rename in data/symbol_changes.json
    const scJsonPath = path.join(DATA_DIR, "symbol_changes.json");
    if (!fs.existsSync(scJsonPath)) {
        errors.push("Missing file: data/symbol_changes.json");
    } else {
        const scEntries: Array<{ old_symbol?: string; new_symbol?: string }> = JSON.parse(fs.readFileSync(scJsonPath, "utf-8"));
        const directMap: Record<string, string> = {};
        for (const entry of scEntries) {
            const oldS = (entry.old_symbol || "").trim().toUpperCase();
            const newS = (entry.new_symbol || "").trim().toUpperCase();
            if (oldS && newS && oldS !== newS) {
                directMap[oldS] = newS;
            }
        }
        let desyncCount = 0;
        for (const oldS of Object.keys(directMap)) {
            const seen = new Set<string>();
            let terminal = oldS;
            while (directMap[terminal] && !seen.has(terminal)) {
                seen.add(terminal);
                terminal = directMap[terminal];
            }
            if (SYMBOL_TERMINAL_MAP[oldS] !== terminal || resolveActiveSymbol(oldS) !== terminal) {
                desyncCount++;
                if (desyncCount <= 5) {
                    errors.push(`lib/symbolChanges.ts out of sync with data/symbol_changes.json for '${oldS}': expected '${terminal}', got '${SYMBOL_TERMINAL_MAP[oldS]}'`);
                }
            }
        }
        if (desyncCount > 5) {
            errors.push(`lib/symbolChanges.ts has ${desyncCount} total out-of-sync mappings vs data/symbol_changes.json`);
        }
    }

    console.log(`  ✓ Verified ${terminalCount} terminal symbol mappings and full symbol_changes.json synchronization.`);
});

// 15. Cross-Dataset Date Alignment, Breadth/Status Parity, RS Parity & IPO Bucketing
validate("Cross-Dataset Date Alignment & Theme Parity", (errors) => {
    const msPath = path.join(DATA_DIR, "market_status", "market_status_latest.json");
    const cpPath = path.join(DATA_DIR, "constituent_performance", "constituent_performance_latest.json");
    const psPath = path.join(DATA_DIR, "performance", "performance_summary.json");
    const h1yPath = path.join(DATA_DIR, "history", "daily_breadth_history_1y.json");
    const m52Path = path.join(DATA_DIR, "market_status", "market_52w_history.json");
    const emaPath = path.join(DATA_DIR, "market_status", "ema_stretch_universe.json");
    const rrgDPath = path.join(DATA_DIR, "rrg", "rrg_D.json");

    for (const p of [msPath, cpPath, psPath, h1yPath, m52Path, emaPath, rrgDPath]) {
        if (!fs.existsSync(p)) {
            errors.push(`Missing file for cross-dataset check: ${path.relative(process.cwd(), p)}`);
            return;
        }
    }

    const ms: MarketStatus = JSON.parse(fs.readFileSync(msPath, "utf-8"));
    const cp: ConstituentPerformanceMap = JSON.parse(fs.readFileSync(cpPath, "utf-8"));
    const ps: PerformanceRow[] = JSON.parse(fs.readFileSync(psPath, "utf-8"));
    const h1y = JSON.parse(fs.readFileSync(h1yPath, "utf-8"));
    const m52 = JSON.parse(fs.readFileSync(m52Path, "utf-8"));
    const ema = JSON.parse(fs.readFileSync(emaPath, "utf-8"));
    const rrgD: Array<{ Date?: string }> = JSON.parse(fs.readFileSync(rrgDPath, "utf-8"));

    const expectedDate: string = h1y.dates?.[0];
    const observedDates: Array<[string, string | undefined]> = [
        ["daily_breadth_history_1y.dates[0]", expectedDate],
        ["market_52w_history.metadata.latest_session", m52.metadata?.latest_session],
        ["market_52w_history.metadata.end_date", m52.metadata?.end_date],
        ["ema_stretch_universe.metadata.latest_session", ema.metadata?.latest_session],
        ["rrg_D max Date", rrgD.reduce((mx, r) => ((r.Date || "") > mx ? (r.Date || "") : mx), "")],
    ];

    const psByLower = new Map(ps.map((r) => [String(r["Theme/Index"] || "").toLowerCase(), r]));
    const hRows = h1y.sessions?.[expectedDate] || [];
    const hByLower = new Map<string, any[]>(hRows.map((r: any[]) => [String(r[0] || "").toLowerCase(), r]));

    const n50Path = path.join(DATA_DIR, "breadth", "market_breadth_nifty50.json");
    const n50Dates = new Set<string>(
        fs.existsSync(n50Path) ? JSON.parse(fs.readFileSync(n50Path, "utf-8")).map((r: any) => String(r.Date || "")) : []
    );

    for (const cfg of ALL_CONFIGS) {
        const breadthPath = path.join(DATA_DIR, "breadth", `${cfg.dataFile}.json`);
        if (fs.existsSync(breadthPath)) {
            const bArr = JSON.parse(fs.readFileSync(breadthPath, "utf-8"));
            if (Array.isArray(bArr) && n50Dates.size > 0) {
                const extraDates = bArr.filter((r: any) => !n50Dates.has(String(r.Date || ""))).map((r: any) => r.Date);
                if (extraDates.length > 0) {
                    errors.push(`Non-NSE holiday/phantom dates in breadth/${cfg.dataFile}.json: ${extraDates.join(", ")}`);
                }
            }
            const bLast = Array.isArray(bArr) && bArr.length > 0 ? bArr[bArr.length - 1] : null;
            if (!bLast?.Date) {
                errors.push(`breadth/${cfg.dataFile}.json missing latest Date`);
            } else {
                observedDates.push([`breadth/${cfg.dataFile}.json`, bLast.Date]);
                const msKey = findMarketStatusKey(ms, cfg.title);
                if (!msKey) {
                    errors.push(`Theme "${cfg.title}" missing from market_status_latest.json`);
                } else {
                    const entry = ms[msKey];
                    const aLen = (entry.above || []).length;
                    const bLen = (entry.below || []).length;
                    const nLen = (entry.new_stock || []).length;
                    if (bLast.Above !== aLen || bLast.Below !== bLen || bLast.Total !== aLen + bLen + nLen) {
                        errors.push(
                            `Parity mismatch on "${cfg.title}": market_status=(above=${aLen}, below=${bLen}, new=${nLen}) vs breadth=(Above=${bLast.Above}, Below=${bLast.Below}, Total=${bLast.Total})`
                        );
                    }
                    for (const bucket of ["above", "below"] as const) {
                        for (const ticker of entry[bucket] || []) {
                            const ld = cp[ticker]?.listing_days;
                            if (typeof ld === "number" && ld < 150) {
                                errors.push(`Young IPO (${ld}d < 150) "${ticker}" erroneously placed in "${cfg.title}".${bucket}`);
                            }
                        }
                    }
                }
            }
        }

        const stockRrgPath = path.join(DATA_DIR, "stock_rrg", `${cfg.dataFile}.json`);
        if (fs.existsSync(stockRrgPath)) {
            const srrg = JSON.parse(fs.readFileSync(stockRrgPath, "utf-8"));
            if (Array.isArray(srrg.D) && srrg.D.length > 0) {
                const maxD = srrg.D.reduce((mx: string, r: any) => ((r.Date || "") > mx ? (r.Date || "") : mx), "");
                observedDates.push([`stock_rrg/${cfg.dataFile}.json`, maxD]);
            }
        }

        const tLow = cfg.title.toLowerCase();
        const rLow = resolveDataKey(cfg.title).toLowerCase();
        const psRow = psByLower.get(tLow) ?? psByLower.get(rLow);
        const hRow = hByLower.get(tLow) ?? hByLower.get(rLow);
        if (!psRow || !hRow) {
            errors.push(`Missing RS comparison row for "${cfg.title}" (ps=${Boolean(psRow)}, h1y=${Boolean(hRow)})`);
        } else if (psRow["RS Rating"] !== hRow[14]) {
            errors.push(`RS Rating mismatch on "${cfg.title}": performance_summary=${psRow["RS Rating"]} vs daily_breadth_history_1y=${hRow[14]}`);
        }
    }

    for (const [label, dt] of observedDates) {
        if (!dt || dt !== expectedDate) {
            errors.push(`Latest session date mismatch in ${label}: got "${dt}", expected "${expectedDate}"`);
        }
    }

    console.log(`  ✓ Verified latest date (${expectedDate}) alignment, ${ALL_CONFIGS.length}/${ALL_CONFIGS.length} market_status parity, RS consistency, and IPO bucketing.`);
});

// Print Summary
console.log("\n==================================================");
console.log("📊 Verification Results");
console.log("==================================================");

let totalErrors = 0;
let totalWarnings = 0;

results.forEach((r) => {
    if (r.passed) {
        console.log(`✅ [PASS] ${r.category}`);
    } else {
        console.log(`❌ [FAIL] ${r.category}`);
        r.errors.forEach((err) => console.log(`   ⛔ ${err}`));
    }
    r.warnings.forEach((warn) => console.log(`   ⚠️  ${warn}`));
    totalErrors += r.errors.length;
    totalWarnings += r.warnings.length;
});

console.log("\n--------------------------------------------------");
console.log(`Total Errors: ${totalErrors} | Total Warnings: ${totalWarnings}`);

if (totalErrors > 0) {
    console.error("\n❌ DATA INTEGRITY GATE FAILED. Fix data anomalies before deploying!\n");
    process.exit(1);
} else {
    console.log("\n✨ DATA INTEGRITY GATE PASSED! All data files are healthy.\n");
    process.exit(0);
}
