#!/usr/bin/env python3
"""
scripts/export_stock_rrg.py
===========================
Ultra-fast vectorized exporter for stock-level Relative Rotation Graph (RRG) 
JSON payloads for all Broad Market Indices, Sectoral Indices, and Industry Themes.

Exports stock RRG metrics (D, W, M) for ALL 729 universe stocks relative to
every benchmark index so custom watchlists can plot ANY stock vs ANY benchmark.
"""

import os
import sys
import json
import glob
import argparse
from pathlib import Path
import pandas as pd
import numpy as np

# Ensure scripts directory is in sys.path
scripts_dir = Path(__file__).resolve().parent
if str(scripts_dir) not in sys.path:
    sys.path.insert(0, str(scripts_dir))

def resample_pivot(df_pivot, tf):
    if tf == "D":
        return df_pivot
    rule = "W-FRI" if tf == "W" else "ME"
    res = df_pivot.resample(rule).last()
    return res.dropna(how="all")

def compute_rrg_matrix(df_stock_close, ser_bench_close, tail_length=35):
    # Align dates between stocks and benchmark
    combined_bench = ser_bench_close.reindex(df_stock_close.index).dropna()
    df_aligned = df_stock_close.reindex(combined_bench.index).dropna(how="all")
    
    if len(combined_bench) < 23:
        return []

    # 1. RS = 100 * (Asset / Benchmark)
    df_rs = 100.0 * df_aligned.div(combined_bench, axis=0)

    # 2. RS_Ratio = 100 * (RS / SMA(RS, 14))
    df_rs_ma = df_rs.rolling(window=14, min_periods=14).mean()
    df_ratio = 100.0 * (df_rs / df_rs_ma)

    # 3. RS_Momentum = 100 * (RS_Ratio / SMA(RS_Ratio, 9))
    df_ratio_ma = df_ratio.rolling(window=9, min_periods=9).mean()
    df_mom = 100.0 * (df_ratio / df_ratio_ma)

    # Filter tail
    df_r_tail = df_ratio.iloc[-tail_length:]
    df_m_tail = df_mom.iloc[-tail_length:]

    # Unstack into long DataFrame in 1 ms
    df_long = df_r_tail.unstack().reset_index()
    df_long.columns = ["Ticker", "Date", "RS_Ratio"]
    df_long["RS_Momentum"] = df_m_tail.unstack().values
    
    df_long = df_long.dropna(subset=["RS_Ratio", "RS_Momentum"])
    df_long["Date"] = df_long["Date"].dt.strftime("%Y-%m-%d")
    df_long["RS_Ratio"] = df_long["RS_Ratio"].round(2)
    df_long["RS_Momentum"] = df_long["RS_Momentum"].round(2)

    return df_long[["Date", "Ticker", "RS_Ratio", "RS_Momentum"]].to_dict(orient="records")

def main():
    parser = argparse.ArgumentParser(description="Export constituent stock RRG data for Next.js app")
    parser.add_argument("--output", type=str, default="data", help="Output data directory")
    parser.add_argument("--source", type=str, default="../nifty-breadth", help="Source directory containing CSVs and Parquet")
    args = parser.parse_args()

    output_dir = Path(args.output).resolve()
    source_dir = Path(args.source).resolve()
    stock_rrg_dir = output_dir / "stock_rrg"
    stock_rrg_dir.mkdir(parents=True, exist_ok=True)

    # Load market_status to map titles/keys to universe constituents
    ms_file = output_dir / "market_status" / "market_status_latest.json"
    market_status = {}
    if ms_file.exists():
        try:
            with open(ms_file) as f:
                market_status = json.load(f)
        except Exception:
            pass

    ipo_universe_tickers = set()
    regular_universe_tickers = set()
    for key, val in market_status.items():
        if isinstance(val, dict):
            target_set = ipo_universe_tickers if key.strip().upper() == "IPO" else regular_universe_tickers
            target_set.update(val.get("above", []))
            target_set.update(val.get("below", []))
            target_set.update(val.get("new_stock", []))

    regular_universe_tickers_list = sorted(list(regular_universe_tickers))
    ipo_universe_tickers_list = sorted(list(ipo_universe_tickers))
    all_universe_tickers_list = sorted(list(regular_universe_tickers | ipo_universe_tickers))
    print(f"Total unique universe tickers for RRG export: {len(regular_universe_tickers_list)} regular + {len(ipo_universe_tickers_list)} IPO ({len(all_universe_tickers_list)} combined)", flush=True)

    # Look for parquet master database
    parquet_paths = [
        source_dir / "nse_master_adjusted_2014_onwards.parquet",
        Path("/home/ubuntu/NSE_data/nse_master_adjusted_2014_onwards.parquet"),
        Path("/opt/nse-data/nse_master_bhav_with_delivery_2014_onwards.parquet"),
        Path("/Users/sumeetdas/Antigravity_NSE_Data/nse_master_adjusted_2014_onwards.parquet"),
        Path("/Users/sumeetdas/Antigravity_NSE_Data/nse_master_bhav_with_delivery_2014_onwards.parquet"),
    ]
    parquet_file = next((p for p in parquet_paths if p.exists()), None)

    if not parquet_file:
        print("ERROR: Parquet database not found.", flush=True)
        return

    print(f"Loading stock master price history from {parquet_file.name}...", flush=True)
    import pyarrow.dataset as ds
    try:
        _ds = ds.dataset(str(parquet_file), format="parquet", partitioning="hive" if parquet_file.is_dir() else None)
        _schema_cols = set(_ds.schema.names)
    except Exception:
        _schema_cols = set()

    has_series = "series" in _schema_cols
    has_adj = "adj_close" in _schema_cols
    has_year = "year" in _schema_cols

    close_col = "adj_close" if has_adj else "close"
    read_cols = ["symbol", "trade_date", close_col]
    if has_series:
        read_cols.append("series")

    filters = [("year", ">=", 2024)] if has_year else None

    try:
        df_master = pd.read_parquet(parquet_file, columns=read_cols, filters=filters)
    except Exception:
        try:
            df_master = pd.read_parquet(parquet_file, columns=["symbol", "trade_date", close_col])
        except Exception:
            df_master = pd.read_parquet(parquet_file, columns=["symbol", "trade_date", "close"])

    if close_col != "close" and close_col in df_master.columns:
        df_master = df_master.rename(columns={close_col: "close"})

    try:
        from symbol_change_util import get_terminal_symbol_map
        terminal_map = get_terminal_symbol_map()
        df_master["symbol"] = df_master["symbol"].astype(str).str.strip().str.upper().map(lambda s: terminal_map.get(s, s))
    except Exception as e:
        print(f"Notice: symbol mapping in export_stock_rrg: {e}", flush=True)

    df_master["symbol_ns"] = df_master["symbol"].astype(str).apply(lambda s: s if s.endswith(".NS") else f"{s}.NS")
    clean_universe_set = set(all_universe_tickers_list)
    df_eq = df_master[df_master["symbol_ns"].isin(clean_universe_set)]

    if "series" in df_eq.columns:
        equity_series = ["EQ", "BE", "BZ", "SM", "ST", "SZ"]
        df_eq = df_eq[df_eq["series"].isin(equity_series)]
        _series_priority = {"EQ": 0, "BE": 1, "BZ": 2, "SM": 3, "ST": 4, "SZ": 5}
        df_eq["_sprio"] = df_eq["series"].map(lambda s: _series_priority.get(s, 99) if isinstance(s, str) else 99)
        df_eq = df_eq.sort_values(["symbol_ns", "trade_date", "_sprio"])
        df_eq = df_eq.drop_duplicates(subset=["symbol_ns", "trade_date"], keep="first")
        df_eq = df_eq.drop(columns=["_sprio", "series"])
    else:
        df_eq = df_eq.drop_duplicates(subset=["symbol_ns", "trade_date"])

    # Pivot into single wide DataFrame: Date x Ticker
    df_pivot_daily = df_eq.pivot(index="trade_date", columns="symbol_ns", values="close").sort_index()
    df_pivot_daily.index = pd.to_datetime(df_pivot_daily.index)
    print(f"Pivoted stock price history matrix: {df_pivot_daily.shape[0]} dates x {df_pivot_daily.shape[1]} stocks.", flush=True)

    if not has_adj:
        print("Adjusting unadjusted corporate action price drops via corporate_actions_util...", flush=True)
        try:
            from corporate_actions_util import apply_corporate_actions_pandas
            df_pivot_daily = apply_corporate_actions_pandas(df_pivot_daily)
        except Exception as e:
            print(f"WARN: Failed to apply corporate actions in export_stock_rrg: {e}", flush=True)
    else:
        print("Parquet data is pre-adjusted (adj_close) — corporate actions applied at source.", flush=True)

    # Pre-resample stock matrix for W and M
    df_pivot_weekly = resample_pivot(df_pivot_daily, "W")
    df_pivot_monthly = resample_pivot(df_pivot_daily, "M")

    stock_matrices = {
        "D": df_pivot_daily,
        "W": df_pivot_weekly,
        "M": df_pivot_monthly,
    }

    # Discover all breadth CSV files + dynamically generated market_breadth_ipo.json
    csv_files = sorted(glob.glob(str(source_dir / "market_breadth_*.csv")) + glob.glob(str(source_dir / "breadth_*.csv")))
    breadth_sources: dict[str, tuple[str, Path]] = {}
    for p in csv_files:
        df_name = os.path.basename(p).replace(".csv", "")
        breadth_sources[df_name] = ("csv", Path(p))
    ipo_json_path = output_dir / "breadth" / "market_breadth_ipo.json"
    if "market_breadth_ipo" not in breadth_sources and ipo_json_path.exists():
        breadth_sources["market_breadth_ipo"] = ("json", ipo_json_path)

    # Parse config.ts for id -> title lookup
    import re
    id_to_title = {}
    config_path = output_dir.parent / "lib" / "config.ts"
    if config_path.exists():
        content = config_path.read_text()
        for match in re.finditer(r'id:\s*"([^"]+)",\s*title:\s*"([^"]+)"', content):
            id_to_title[match.group(1)] = match.group(2)

    ms_by_norm_key = {}
    for k, v in market_status.items():
        norm_key = re.sub(r"[^a-z0-9]", "", k.lower())
        ms_by_norm_key[norm_key] = v

    benchmark_constituents_map = {}
    for dataFile in breadth_sources:
        title = id_to_title.get(dataFile, "")
        
        found_val = None
        if title:
            norm_title = re.sub(r"[^a-z0-9]", "", title.lower())
            found_val = ms_by_norm_key.get(norm_title)
            
        if not found_val:
            clean_dataFile = dataFile.replace("market_breadth_", "").replace("breadth_theme_", "").replace("breadth_", "")
            norm_dataFile = re.sub(r"[^a-z0-9]", "", clean_dataFile)
            found_val = ms_by_norm_key.get(norm_dataFile)

        if not found_val and dataFile == "breadth_oilgas":
            found_val = market_status.get("NIFTY OIL AND GAS") or market_status.get("NIFTY OIL & GAS") or ms_by_norm_key.get("niftyoilgas")

        if found_val and isinstance(found_val, dict):
            c_set = set(found_val.get("above", []) + found_val.get("below", []) + found_val.get("new_stock", []))
            benchmark_constituents_map[dataFile] = sorted(list(c_set))
        else:
            benchmark_constituents_map[dataFile] = []

    success_count = 0

    for dataFile, (src_kind, src_path) in breadth_sources.items():
        try:
            raw_df = pd.read_csv(src_path) if src_kind == "csv" else pd.read_json(src_path)
            bench_df = raw_df[["Date", "Index_Close"]]
            if bench_df.empty:
                continue

            bench_df["Date"] = pd.to_datetime(bench_df["Date"])
            bench_pivot_d = bench_df.set_index("Date")["Index_Close"].sort_index()

            bench_pivots = {
                "D": bench_pivot_d,
                "W": resample_pivot(bench_pivot_d.to_frame(), "W")["Index_Close"],
                "M": resample_pivot(bench_pivot_d.to_frame(), "M")["Index_Close"],
            }

            target_tickers = (
                (benchmark_constituents_map.get(dataFile, []) or ipo_universe_tickers_list)
                if dataFile == "market_breadth_ipo"
                else regular_universe_tickers_list
            )
            payload = {
                "constituents": benchmark_constituents_map.get(dataFile, []),
                "D": [], "W": [], "M": [],
                "skipped": {"D": [], "W": [], "M": []}
            }

            for tf in ["D", "W", "M"]:
                mat = stock_matrices[tf]
                cols_for_tf = [c for c in target_tickers if c in mat.columns]
                records = compute_rrg_matrix(mat[cols_for_tf], bench_pivots[tf]) if cols_for_tf else []
                processed = set(r["Ticker"] for r in records)
                skipped = [t for t in target_tickers if t not in processed]
                payload[tf] = records
                payload["skipped"][tf] = skipped

            out_file = stock_rrg_dir / f"{dataFile}.json"
            with open(out_file, "w") as f:
                json.dump(payload, f)

            success_count += 1
        except Exception as e:
            print(f"  ERR {dataFile}: {e}", flush=True)

    print(f"✓ Export complete: Vectorized stock RRG data exported for {success_count} index/theme pages.", flush=True)
    os._exit(0)

if __name__ == "__main__":
    main()
