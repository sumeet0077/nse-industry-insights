#!/usr/bin/env python3
"""
export_json.py
==============
Run this AFTER fetch_breadth_data.py completes on the OCI server.
Auto-discovers all breadth CSV files and exports compact JSON for the Next.js frontend.

Usage:
    python3 export_json.py --output /path/to/nse-industry-insights/data --source /path/to/nifty-dashboard
"""

import os
import sys
import json
import argparse
import glob
import shutil
import pandas as pd
import numpy as np
from pathlib import Path
from datetime import timedelta

# Ensure scripts directory is in sys.path for local utility imports
scripts_dir = Path(__file__).resolve().parent
if str(scripts_dir) not in sys.path:
    sys.path.insert(0, str(scripts_dir))

def export_performance_summary(output_dir: Path, source_dir: Path):
    """Calculate and export the performance summary heatmap data."""
    perf_dir = output_dir / "performance"
    perf_dir.mkdir(parents=True, exist_ok=True)
    
    print("  Calculating Performance Summary...")
    
    # First, find the Nifty 50 baseline for RS (20D) and RS (50D) calculation
    baseline_file = source_dir / "market_breadth_nifty50.csv"
    nifty_latest_price = 0
    nifty_5d_price = 0
    nifty_10d_price = 0
    nifty_20d_price = 0
    nifty_50d_price = 0
    
    master_dates = None
    if baseline_file.exists():
        try:
            b_df = pd.read_csv(baseline_file)
            if not b_df.empty and 'Index_Close' in b_df.columns:
                b_df['Date'] = pd.to_datetime(b_df['Date'])
                if hasattr(b_df['Date'].dt, 'tz') and b_df['Date'].dt.tz is not None:
                    b_df['Date'] = b_df['Date'].dt.tz_localize(None)
                b_df = b_df.sort_values('Date').drop_duplicates(subset=['Date'], keep='last')
                master_dates = pd.DatetimeIndex(b_df['Date'])
                if len(b_df) >= 1:
                    nifty_latest_price = b_df.iloc[-1]['Index_Close']
                if len(b_df) >= 6:
                    nifty_5d_price = b_df.iloc[-6]['Index_Close']
                if len(b_df) >= 11:
                    nifty_10d_price = b_df.iloc[-11]['Index_Close']
                if len(b_df) >= 21:
                    nifty_20d_price = b_df.iloc[-21]['Index_Close']
                if len(b_df) >= 51:
                    nifty_50d_price = b_df.iloc[-51]['Index_Close']
        except Exception as e:
            print(f"    Warning: Could not process Nifty 50 baseline for RS: {e}")

    periods = {
        "1 Day": 1,
        "1 Week": 7,
        "1 Month": 30,
        "3 Months": 90,
        "6 Months": 180,
        "YTD": None,
        "1 Year": 365,
        "3 Years": 365*3,
        "5 Years": 365*5
    }
    
    # Load all themes (CSV from source_dir + dynamic breadth JSONs such as market_breadth_ipo)
    patterns = [
        str(source_dir / "market_breadth_*.csv"),
        str(source_dir / "breadth_*.csv"),
    ]
    csv_files = []
    for pattern in patterns:
        csv_files.extend(glob.glob(pattern))
        
    csv_files = sorted(set(csv_files))
    breadth_sources: list[tuple[str, str, Path]] = []
    seen_keys: set[str] = set()
    for csv_path in csv_files:
        key = os.path.basename(csv_path).replace(".csv", "")
        if key not in seen_keys:
            seen_keys.add(key)
            breadth_sources.append((key, "csv", Path(csv_path)))
    ipo_breadth_json = output_dir / "breadth" / "market_breadth_ipo.json"
    if "market_breadth_ipo" not in seen_keys and ipo_breadth_json.exists():
        breadth_sources.append(("market_breadth_ipo", "json", ipo_breadth_json))
    summary_data = []
    
    # ── Build id→title lookup map ONCE before the loop ──────────────────
    # Reading config.ts inside every CSV iteration was slow & caused a
    # critical bug: if 'title' was never matched for a row, the variable
    # leaked from the previous iteration, silently mislabelling rows.
    import re
    id_to_title: dict = {}
    try:
        config_path = Path(__file__).parent.parent / "lib" / "config.ts"
        if config_path.exists():
            content = config_path.read_text()
            for match in re.finditer(r'id:\s*"([^"]+)",\s*title:\s*"([^"]+)"', content):
                id_to_title[match.group(1)] = match.group(2)
    except Exception as e:
        print(f"Warning: Could not parse config.ts for title mapping: {e}")
    # ────────────────────────────────────────────────────────────────────
    
    for key, src_kind, src_path in breadth_sources:
        # Reset title each iteration — critical to prevent bleed-over between rows
        title = id_to_title.get(key)
        
        # Skip files with no matching config entry (e.g. stale/deleted themes)
        if not title:
            print(f"    SKIP {key} (no config.ts mapping found)")
            continue
            
        try:
            df = pd.read_csv(src_path) if src_kind == "csv" else pd.read_json(src_path)
            if df.empty or 'Index_Close' not in df.columns:
                continue
                
            df['Date'] = pd.to_datetime(df['Date'])
            if hasattr(df['Date'].dt, 'tz') and df['Date'].dt.tz is not None:
                df['Date'] = df['Date'].dt.tz_localize(None)
            df = df.sort_values('Date').drop_duplicates(subset=['Date'], keep='last')
            if master_dates is not None and not master_dates.empty:
                df_cal = df[df['Date'].isin(master_dates)]
                if not df_cal.empty:
                    df = df_cal
            latest = df.iloc[-1]
            current_price = latest['Index_Close']
            current_date = latest['Date']
            
            row = {"Theme/Index": title}
            
            for p_name, days in periods.items():
                if p_name == "YTD":
                    target_date = pd.Timestamp(year=current_date.year - 1, month=12, day=31)
                else:
                    target_date = current_date - timedelta(days=days)
                mask = df['Date'] <= target_date
                if mask.any():
                    past_row = df[mask].iloc[-1]
                    past_price = past_row['Index_Close']
                    if past_price > 0:
                        ret = ((current_price - past_price) / past_price) * 100
                        row[p_name] = round(ret, 2)
                    else:
                        row[p_name] = None
                else:
                    row[p_name] = None
                    
            aligned_df = (
                df.set_index('Date').reindex(master_dates)
                if (master_dates is not None and not master_dates.empty)
                else df
            )
            n_bars = len(aligned_df)
            aligned_curr = aligned_df.iloc[-1]['Index_Close'] if n_bars >= 1 else np.nan
            cur_for_rs = float(aligned_curr) if (pd.notna(aligned_curr) and aligned_curr > 0) else current_price

            for rs_label, offset, nifty_past in (
                ("RS (5D)", 6, nifty_5d_price),
                ("RS (10D)", 11, nifty_10d_price),
                ("RS (20D)", 21, nifty_20d_price),
                ("RS (50D)", 51, nifty_50d_price),
            ):
                row[rs_label] = None
                if cur_for_rs > 0 and nifty_latest_price > 0 and nifty_past > 0 and n_bars >= offset:
                    past_px = aligned_df.iloc[-offset]['Index_Close']
                    if pd.notna(past_px) and past_px > 0:
                        current_ratio = cur_for_rs / nifty_latest_price
                        past_ratio = float(past_px) / nifty_past
                        rs_val = ((current_ratio - past_ratio) / past_ratio) * 100
                        row[rs_label] = None if pd.isna(rs_val) else round(float(rs_val), 2)

            # IBD RS Raw Score Calculation (4 Quarters: 40% Q1, 20% Q2, 20% Q3, 20% Q4)
            q1_ret, q2_ret, q3_ret, q4_ret = (
                ((cur_for_rs - float(aligned_df.iloc[-offset]['Index_Close'])) / float(aligned_df.iloc[-offset]['Index_Close'])) * 100
                if (cur_for_rs > 0 and n_bars >= offset and pd.notna(aligned_df.iloc[-offset]['Index_Close']) and aligned_df.iloc[-offset]['Index_Close'] > 0)
                else None
                for offset in (64, 127, 190, 253)
            )

            rs_raw = None
            if q1_ret is not None and q2_ret is not None and q3_ret is not None and q4_ret is not None:
                rs_raw = (0.4 * q1_ret) + (0.2 * q2_ret) + (0.2 * q3_ret) + (0.2 * q4_ret)
            elif q1_ret is not None and q2_ret is not None and q3_ret is not None:
                rs_raw = (0.5 * q1_ret) + (0.25 * q2_ret) + (0.25 * q3_ret)
            elif q1_ret is not None and q2_ret is not None:
                rs_raw = (0.6 * q1_ret) + (0.4 * q2_ret)
            elif q1_ret is not None:
                rs_raw = 1.0 * q1_ret

            row["_rs_raw_unrounded"] = rs_raw
            row["rs_raw_score"] = round(rs_raw, 2) if rs_raw is not None else None
            
            summary_data.append(row)
            
        except Exception as e:
            print(f"    Error processing {key}: {e}")
            
    if summary_data:
        out_path = perf_dir / "performance_summary.json"
        
        # Calculate Percentile-Ranked RS Rating (1-99) across all sectors/themes using unrounded precision
        # so tiny differences (e.g. 1.9076 vs 1.9139) don't tie artificially and diverge from daily history.
        raw_scores = {
            r["Theme/Index"]: r["_rs_raw_unrounded"]
            for r in summary_data
            if r.get("_rs_raw_unrounded") is not None
        }
        for r in summary_data:
            r.pop("_rs_raw_unrounded", None)
        if raw_scores:
            score_series = pd.Series(raw_scores)
            ranks = score_series.rank(pct=True, method="average")
            rs_ratings = (ranks * 98).round().astype(int) + 1
            for r in summary_data:
                t = r["Theme/Index"]
                if t in rs_ratings:
                    rating_val = int(np.clip(rs_ratings[t], 1, 99))
                    r["RS Rating"] = rating_val
                    r["IBD RS Rating"] = rating_val
                else:
                    r["RS Rating"] = None
                    r["IBD RS Rating"] = None
        else:
            for r in summary_data:
                r["RS Rating"] = None
                r["IBD RS Rating"] = None
        
        # We must serialize via Pandas to guarantee strictly compliant JSON (NaN -> null). 
        # Python's built-in json.dump writes literal 'NaN' which breaks JS parsers.
        df_summary = pd.DataFrame(summary_data)
        
        # Deduplicate rows by Theme/Index to prevent duplicate table rows
        df_summary = df_summary.drop_duplicates(subset=["Theme/Index"], keep="first")
        
        # Replace python NaNs to None for safe serialization just in case
        df_summary = df_summary.where(pd.notna(df_summary), None)
        df_summary.to_json(out_path, orient="records", date_format="iso", indent=2)
        
        print(f"  OK   performance_summary.json ({len(df_summary)} rows)")
    else:
        print("  ERR  Could not generate performance_summary.json")

def export_rrg_data(output_dir: Path, source_dir: Path):
    """Calculate and export RRG data for D, W, M timeframes."""
    rrg_dir = output_dir / "rrg"
    rrg_dir.mkdir(parents=True, exist_ok=True)
    
    # Try to import RRGCalculator from source_dir
    if str(source_dir.resolve()) not in sys.path:
        sys.path.insert(0, str(source_dir.resolve()))
    
    try:
        from rrg_helper import RRGCalculator
    except ImportError:
        print("  SKIP RRG calculation (rrg_helper.py not found in source_dir)")
        return
        
    print("  Calculating RRG Data (Daily, Weekly, Monthly)...")
    
    # Load Benchmark (Nifty 50)
    benchmark_file = source_dir / "market_breadth_nifty50.csv"
    if not benchmark_file.exists():
        print("  SKIP RRG calculation (Benchmark Nifty 50 not found)")
        return
        
    benchmark_df = pd.read_csv(benchmark_file)
    calculator = RRGCalculator(benchmark_df)
    
    # Load all themes
    patterns = [
        str(source_dir / "breadth_*.csv"),
        str(source_dir / "market_breadth_*.csv"),
    ]
    csv_files = []
    for pattern in patterns:
        csv_files.extend(glob.glob(pattern))
    
    df_dict = {}
    for csv_path in csv_files:
        basename = os.path.basename(csv_path)
        key = basename.replace(".csv", "")
        # Use a nice name or just use the key. Streamlit uses actual names, we can use the key for now
        # and map it in the frontend. Let's use the key (e.g., breadth_auto, breadth_theme_copper)
        try:
            df = pd.read_csv(csv_path)
            if not df.empty:
                df_dict[key] = df
        except Exception:
            pass
    ipo_breadth_json = output_dir / "breadth" / "market_breadth_ipo.json"
    if "market_breadth_ipo" not in df_dict and ipo_breadth_json.exists():
        try:
            _ipo_df = pd.read_json(ipo_breadth_json)
            if not _ipo_df.empty:
                if "Date" in _ipo_df.columns:
                    _ipo_df["Date"] = _ipo_df["Date"].astype(str)
                df_dict["market_breadth_ipo"] = _ipo_df
        except Exception:
            pass
            
    if not df_dict:
        print("  SKIP RRG calculation (No theme data found)")
        return
        
    for tf, tf_name in [('D', 'Daily'), ('W', 'Weekly'), ('M', 'Monthly')]:
        try:
            rrg_df = calculator.calculate_rrg_metrics(df_dict, timeframe=tf)
            if not rrg_df.empty:
                out_path = rrg_dir / f"rrg_{tf}.json"
                # Export with date_format="iso"
                if "Date" in rrg_df.columns:
                    rrg_df["Date"] = rrg_df["Date"].astype(str)
                rrg_df.to_json(out_path, orient="records", date_format="iso")
                print(f"  OK   rrg_{tf}.json ({len(rrg_df)} rows)")
            else:
                print(f"  ERR  rrg_{tf}.json is empty")
        except Exception as e:
            print(f"  ERR  rrg_{tf}.json calculation failed: {e}")



def export_all_breadth_files(output_dir: Path, source_dir: Path):
    """Auto-discover and export ALL breadth CSV files as JSON."""
    breadth_dir = output_dir / "breadth"
    breadth_dir.mkdir(parents=True, exist_ok=True)

    # Find all breadth CSVs in the source directory
    patterns = [
        str(source_dir / "market_breadth_*.csv"),
        str(source_dir / "breadth_*.csv"),
    ]

    csv_files = []
    for pattern in patterns:
        csv_files.extend(glob.glob(pattern))

    csv_files = sorted(set(csv_files))
    print(f"  Found {len(csv_files)} breadth CSV files")

    for csv_path in csv_files:
        basename = os.path.basename(csv_path)  # e.g. breadth_auto.csv
        key = basename.replace(".csv", "")  # e.g. breadth_auto

        try:
            df = pd.read_csv(csv_path)
            if "Date" in df.columns:
                df["Date"] = df["Date"].astype(str)
            out_path = breadth_dir / f"{key}.json"
            df.to_json(out_path, orient="records", date_format="iso")
            print(f"  OK   {key} ({len(df)} rows)")
        except Exception as e:
            print(f"  ERR  {key}: {e}")


def export_json_file(output_dir: Path, source_dir: Path, src_name: str, dest_subdir: str, dest_name: str):
    """Copy a JSON file from source to output."""
    dest_dir = output_dir / dest_subdir
    dest_dir.mkdir(parents=True, exist_ok=True)

    src = source_dir / src_name
    if src.exists():
        shutil.copy(src, dest_dir / dest_name)
        print(f"  OK   {dest_name}")
        return True
    else:
        print(f"  SKIP {src_name} not found")
        return False


_NON_DELIV_SERIES = {"BE", "BZ"}
_SERIES_PRIORITY_MAP = {"EQ": 0, "BE": 1, "BZ": 2, "SM": 3, "ST": 4, "SZ": 5, "RR": 6, "IV": 7}


def _build_deliv_streak_and_hist(bars, target_date_str: str, threshold: float = 60.0, hist_limit: int = 10):
    """
    Compute canonical >= threshold delivery streak and trailing valid non-T2T [date, deliv_pct, vol_surge]
    history ending at target_date_str from chronologically sorted daily bars.
    Stops at missing/invalid deliv_pct or BE/BZ Trade-to-Trade rows so forced 100% settlement never leaks.
    """
    if not bars or not target_date_str:
        return None, None

    target_date_str = str(target_date_str)[:10]
    end_idx = None
    for idx in range(len(bars) - 1, -1, -1):
        bd = str(bars[idx].get("trade_date") or "")[:10]
        if bd == target_date_str:
            end_idx = idx
            break
        if bd < target_date_str:
            break
    if end_idx is None:
        return None, None

    latest_bar = bars[end_idx]
    latest_series = str(latest_bar.get("series") or "").strip().upper()
    latest_dp = latest_bar.get("deliv_pct")
    if latest_series in _NON_DELIV_SERIES or latest_dp is None or pd.isna(latest_dp):
        return None, None
    latest_dp_f = float(latest_dp)
    if not (0.0 <= latest_dp_f <= 100.0):
        return None, None

    # 1. Exact canonical >= threshold streak across all valid prior bars in window
    streak = 0
    for idx in range(end_idx, -1, -1):
        b = bars[idx]
        s = str(b.get("series") or "").strip().upper()
        dp = b.get("deliv_pct")
        if s in _NON_DELIV_SERIES or dp is None or pd.isna(dp):
            break
        dp_f = float(dp)
        if not (0.0 <= dp_f <= 100.0) or dp_f < threshold:
            break
        streak += 1

    # 2. Trailing valid non-T2T sessions for client-side dynamic threshold/increasing filter
    hist_rev = []
    for idx in range(end_idx, -1, -1):
        if len(hist_rev) >= hist_limit:
            break
        b = bars[idx]
        s = str(b.get("series") or "").strip().upper()
        dp = b.get("deliv_pct")
        if s in _NON_DELIV_SERIES or dp is None or pd.isna(dp):
            break
        dp_f = float(dp)
        if not (0.0 <= dp_f <= 100.0):
            break
        v = b.get("volume")
        vsma = b.get("vol_sma20")
        vs = None
        if v is not None and pd.notna(v) and vsma is not None and pd.notna(vsma) and float(vsma) > 0:
            vs = round(float(v) / float(vsma), 2)
        hist_rev.append([str(b.get("trade_date"))[:10], round(dp_f, 2), vs])

    hist = list(reversed(hist_rev)) if hist_rev else None
    return int(streak), hist


def compute_delivery_micro_from_parquet(
    parquet_file: Path,
    max_date_str: str | None = None,
    terminal_map: dict | None = None,
    should_purge=None,
    hist_limit: int = 10,
    threshold: float = 60.0,
) -> dict:
    """
    Compute latest delivery %, canonical >= 60% delivery streak, 10D trailing deliv_hist,
    vol_surge, and deliv_surge per '.NS' symbol from master parquet via DuckDB.
    """
    import duckdb
    import datetime as _dt

    pq_glob = str(parquet_file / "**" / "*.parquet") if parquet_file.is_dir() else str(parquet_file)
    ref_year = int(max_date_str[:4]) if max_date_str else _dt.date.today().year
    max_clause = f"AND CAST(b.trade_date AS DATE) <= DATE '{max_date_str}'" if max_date_str else ""

    con = duckdb.connect()
    try:
        con.execute("PRAGMA max_memory = '256MB'")
        con.execute("PRAGMA threads = 2")
        anchor_row = con.execute(
            f"""
            SELECT MAX(CAST(b.trade_date AS DATE))
            FROM read_parquet('{pq_glob}', union_by_name=true) b
            WHERE b.series IN ('EQ', 'BE', 'BZ', 'SM', 'ST', 'SZ', 'RR', 'IV')
              AND b.year >= {ref_year - 1}
              {max_clause}
            """
        ).fetchone()
        if not anchor_row or not anchor_row[0]:
            return {}

        anchor_dt = anchor_row[0]
        anchor_str = str(anchor_dt)[:10]
        anchor_ts = pd.Timestamp(anchor_str)
        min_year = int(anchor_ts.year) - 1

        q_micro = f"""
        SELECT
            TRIM(b.symbol) AS symbol,
            CAST(b.trade_date AS DATE) AS trade_date,
            UPPER(TRIM(b.series)) AS series,
            b.deliv_pct,
            b.deliv_qty,
            b.volume
        FROM read_parquet('{pq_glob}', union_by_name=true) b
        WHERE b.series IN ('EQ', 'BE', 'BZ', 'SM', 'ST', 'SZ', 'RR', 'IV')
          AND b.year >= {min_year}
          AND CAST(b.trade_date AS DATE) BETWEEN (DATE '{anchor_str}' - INTERVAL 150 DAY) AND DATE '{anchor_str}'
          AND NOT b.symbol LIKE '%-RE%'
          AND NOT b.symbol LIKE '%-RE1%'
          AND NOT b.symbol LIKE '%-RE2%'
        """
        df = con.execute(q_micro).df()
    finally:
        con.close()

    if df.empty:
        return {}

    if should_purge is not None:
        df = df[~df["symbol"].astype(str).map(should_purge)]
    if terminal_map:
        uniq = df["symbol"].unique()
        smap = {s: terminal_map.get(str(s).strip().upper(), str(s).strip().upper()) for s in uniq}
        df["symbol"] = df["symbol"].map(smap)
        if should_purge is not None:
            df = df[~df["symbol"].astype(str).map(should_purge)]

    if df.empty:
        return {}

    df["trade_date"] = pd.to_datetime(df["trade_date"]).dt.tz_localize(None)
    df["_sprio"] = df["series"].map(lambda s: _SERIES_PRIORITY_MAP.get(str(s).strip().upper(), 99))
    df = df.sort_values(["symbol", "trade_date", "_sprio"]).drop_duplicates(subset=["symbol", "trade_date"], keep="first")

    df["deliv_pct"] = pd.to_numeric(df["deliv_pct"], errors="coerce")
    df["deliv_qty"] = pd.to_numeric(df["deliv_qty"], errors="coerce")
    df["volume"] = pd.to_numeric(df["volume"], errors="coerce")

    df["vol_sma20"] = df.groupby("symbol", sort=False)["volume"].transform(
        lambda s: s.shift(1).rolling(20, min_periods=5).mean()
    )
    df["dq_sma20"] = df.groupby("symbol", sort=False)["deliv_qty"].transform(
        lambda s: s.shift(1).rolling(20, min_periods=5).mean()
    )

    out = {}
    for sym, grp in df.groupby("symbol", sort=False):
        if grp.empty:
            continue
        last_row = grp.iloc[-1]
        if last_row["trade_date"] != anchor_ts:
            continue

        sym_ns = sym if str(sym).endswith(".NS") else f"{sym}.NS"
        last_series = str(last_row["series"] or "").strip().upper()
        v = last_row["volume"]
        vsma = last_row["vol_sma20"]
        vol_surge = round(float(v) / float(vsma), 2) if (pd.notna(v) and pd.notna(vsma) and float(vsma) > 0) else None

        if last_series in _NON_DELIV_SERIES:
            out[sym_ns] = {
                "deliv_pct": None,
                "deliv_streak": None,
                "deliv_hist": None,
                "vol_surge": vol_surge,
                "deliv_surge": None,
            }
            continue

        dp = last_row["deliv_pct"]
        dq = last_row["deliv_qty"]
        dqsma = last_row["dq_sma20"]
        deliv_pct_val = round(float(dp), 2) if (pd.notna(dp) and 0.0 <= float(dp) <= 100.0) else None
        deliv_surge = (
            round(float(dq) / float(dqsma), 2)
            if (deliv_pct_val is not None and pd.notna(dq) and pd.notna(dqsma) and float(dqsma) > 0)
            else None
        )

        bars = []
        for row_t in zip(
            grp["trade_date"].dt.strftime("%Y-%m-%d"),
            grp["series"],
            grp["deliv_pct"],
            grp["volume"],
            grp["vol_sma20"],
        ):
            bars.append({
                "trade_date": row_t[0],
                "series": row_t[1],
                "deliv_pct": None if pd.isna(row_t[2]) else float(row_t[2]),
                "volume": None if pd.isna(row_t[3]) else float(row_t[3]),
                "vol_sma20": None if pd.isna(row_t[4]) else float(row_t[4]),
            })

        streak, hist = _build_deliv_streak_and_hist(
            bars, anchor_str, threshold=threshold, hist_limit=hist_limit
        )
        out[sym_ns] = {
            "deliv_pct": deliv_pct_val,
            "deliv_streak": streak,
            "deliv_hist": hist,
            "vol_surge": vol_surge,
            "deliv_surge": deliv_surge,
        }
    return out


def _export_ipo_cohort_outputs(
    df_pivot: "pd.DataFrame",
    parquet_file: Path,
    output_dir: Path,
    result: dict,
    terminal_map: dict | None = None,
):
    """
    Dynamically compute the rolling IPO Cohort Breadth & Equal-Weighted Index
    (data/breadth/market_breadth_ipo.json) and update market_status_latest.json['IPO']
    so Broad Market -> IPO works automatically without manual symbol lists.
    """
    try:
        import duckdb
        n50_json = output_dir / "breadth" / "market_breadth_nifty50.json"
        if not n50_json.exists():
            print("  SKIP IPO cohort breadth (market_breadth_nifty50.json not found)")
            return

        with open(n50_json, "r") as f:
            n50_dates = sorted({str(r["Date"])[:10] for r in json.load(f) if r.get("Date")})
        if not n50_dates:
            return

        # Reindex df_pivot onto NSE Nifty 50 trading spine within pivot span
        n50_ts = pd.to_datetime(n50_dates)
        spine = n50_ts[(n50_ts >= df_pivot.index.min()) & (n50_ts <= df_pivot.index.max())]
        if spine.empty:
            return

        # Query exact trading-day counts BEFORE df_pivot starts so seasoned equities listed earlier never misclassify as IPOs
        pre_bars: dict[str, int] = {}
        try:
            pq_glob = str(parquet_file / "**" / "*.parquet") if parquet_file.is_dir() else str(parquet_file)
            min_pivot_str = df_pivot.index.min().strftime("%Y-%m-%d")
            con = duckdb.connect()
            con.execute("PRAGMA max_memory = '256MB'")
            q_pre = f"""
            SELECT TRIM(symbol) AS symbol, COUNT(DISTINCT CAST(trade_date AS DATE)) AS pre_cnt
            FROM read_parquet('{pq_glob}', union_by_name=true)
            WHERE CAST(trade_date AS DATE) < DATE '{min_pivot_str}'
              AND series IN ('EQ', 'BE', 'BZ', 'SM', 'ST', 'SZ', 'RR', 'IV')
            GROUP BY 1
            """
            tmap = terminal_map or {}
            for raw_sym, cnt in con.execute(q_pre).fetchall():
                term = tmap.get(str(raw_sym).strip().upper(), str(raw_sym).strip().upper())
                sym_ns = term if term.endswith(".NS") else f"{term}.NS"
                pre_bars[sym_ns] = max(pre_bars.get(sym_ns, 0), int(cnt or 0))
            con.close()
        except Exception as pre_err:
            print(f"    (Notice: pre-window listing age count skipped: {pre_err})")

        # Identify which columns are genuine active/non-ETF equity series
        try:
            from etf_util import is_etf_or_re
        except Exception:
            def is_etf_or_re(_s):
                return False

        valid_cols = [
            c for c in df_pivot.columns
            if not is_etf_or_re(str(c).replace(".NS", "").strip().upper())
        ]
        mat = df_pivot[valid_cols].reindex(spine)
        sma_200 = mat.rolling(window=200, min_periods=150).mean()

        has_px = mat.notna()
        cum_bars = has_px.cumsum()
        for col in mat.columns:
            offset = pre_bars.get(col, 0)
            if offset > 0:
                cum_bars[col] = cum_bars[col] + offset

        # On each session t, IPO cohort = traded on day t AND cumulative NSE sessions < 252
        ipo_mask = has_px & (cum_bars >= 1) & (cum_bars < 252)
        daily_ret = mat.pct_change(fill_method=None)

        # Skip dates before pre-window correction or before meaningful IPO cohort exists
        valid_sma = sma_200.notna() & ipo_mask
        above_mask = (mat > sma_200) & valid_sma
        below_mask = (mat <= sma_200) & valid_sma

        rows = []
        index_val = 100.0
        dates_list = list(mat.index)
        for i, dt_ts in enumerate(dates_list):
            tot = int(ipo_mask.iloc[i].sum())
            if tot == 0:
                continue
            abv = int(above_mask.iloc[i].sum())
            blw = int(below_mask.iloc[i].sum())
            den = abv + blw
            pct = round((abv / den) * 100.0, 6) if den > 0 else 0.0
            if i > 0:
                r_ser = daily_ret.iloc[i][ipo_mask.iloc[i]].dropna()
                if not r_ser.empty:
                    # Clip single extreme corporate-action/listing outliers only for equal-weighted index stability
                    mean_r = float(r_ser.clip(-0.5, 1.0).mean())
                    if np.isfinite(mean_r):
                        index_val *= (1.0 + mean_r)
            rows.append({
                "Date": dt_ts.strftime("%Y-%m-%d"),
                "Above": abv,
                "Below": blw,
                "Total": tot,
                "Percentage": pct,
                "Index_Close": round(index_val, 6),
            })

        if not rows:
            return

        # Latest session market_status['IPO'] strictly aligned with active IPOs on latest date
        last_idx = len(dates_list) - 1
        last_ipo_cols = [col for col in mat.columns if bool(ipo_mask.iloc[last_idx][col])]
        # Keep only active non-ETF symbols present in constituent_performance_latest.json
        above_list, below_list, new_list = [], [], []
        for col in sorted(last_ipo_cols):
            cp_entry = result.get(col)
            if not cp_entry or cp_entry.get("is_ipo") is not True:
                continue
            if cp_entry.get("vol_surge") is None and cp_entry.get("deliv_pct") is None:
                continue
            if bool(above_mask.iloc[last_idx][col]) and (cp_entry.get("listing_days") or 0) >= 150:
                above_list.append(col)
            elif bool(below_mask.iloc[last_idx][col]) and (cp_entry.get("listing_days") or 0) >= 150:
                below_list.append(col)
            else:
                new_list.append(col)

        # Guarantee 1:1 parity between last breadth row and market_status['IPO']
        abv_cnt = len(above_list)
        blw_cnt = len(below_list)
        tot_cnt = abv_cnt + blw_cnt + len(new_list)
        rows[-1]["Above"] = abv_cnt
        rows[-1]["Below"] = blw_cnt
        rows[-1]["Total"] = tot_cnt
        rows[-1]["Percentage"] = round((abv_cnt / (abv_cnt + blw_cnt)) * 100.0, 6) if (abv_cnt + blw_cnt) > 0 else 0.0

        breadth_dir = output_dir / "breadth"
        breadth_dir.mkdir(parents=True, exist_ok=True)
        with open(breadth_dir / "market_breadth_ipo.json", "w") as f:
            json.dump(rows, f)

        ms_path = output_dir / "market_status" / "market_status_latest.json"
        if ms_path.exists():
            with open(ms_path, "r") as f:
                ms_data = json.load(f)
            ms_data["IPO"] = {
                "above": above_list,
                "below": below_list,
                "new_stock": new_list,
            }
            with open(ms_path, "w") as f:
                json.dump(ms_data, f, indent=2)

        print(f"  OK   Dynamic IPO cohort exported ({tot_cnt} active IPOs: above={abv_cnt}, below={blw_cnt}, new={len(new_list)} | {len(rows)} sessions)")
    except Exception as ipo_err:
        print(f"  WARN Dynamic IPO cohort export skipped: {ipo_err}")


def export_constituent_performance(output_dir: Path, source_dir: Path):
    """Calculate constituent performance directly from master NSE Bhavcopy parquet file with corporate action ratio adjustments."""
    perf_dir = output_dir / "constituent_performance"
    perf_dir.mkdir(parents=True, exist_ok=True)
    out_file = perf_dir / "constituent_performance_latest.json"

    parquet_paths = [
        Path("/Users/sumeetdas/Antigravity_NSE_Data/nse_master_adjusted_2014_onwards.parquet"),
        Path("/home/ubuntu/NSE_data/nse_master_adjusted_2014_onwards.parquet"),
        source_dir / "nse_master_adjusted_2014_onwards.parquet",
        Path("/Users/sumeetdas/Antigravity_NSE_Data/nse_master_bhav_with_delivery_2014_onwards.parquet"),
    ]
    parquet_file = next((p for p in parquet_paths if p.exists()), None)

    if not parquet_file:
        print("  WARN Parquet file not found. Falling back to source JSON.")
        export_json_file(output_dir, source_dir, "constituent_performance_latest.json", "constituent_performance", "constituent_performance_latest.json")
        return

    print("  Calculating Constituent Performance from Parquet Bhavcopy...")
    try:
        # ── Read parquet with 'series' column for proper multi-series dedup ──
        # Partitioned parquet datasets can overflow pyarrow's int8 dictionary
        # indices when unifying the 'series' column across year partitions.
        # Workaround: read each partition file individually and concatenate.
        has_series = False
        is_adjusted = False
        df_pivot = None
        latest_deliv_map = {}
        deliv_micro_map = {}

        # ── Fast path: Zero-copy streaming DuckDB read & series-aware dedup (<2 sec, <60MB RAM) ──
        try:
            import duckdb
            import datetime as _dt
            _min_year = _dt.date.today().year - 5
            con = duckdb.connect()
            con.execute("PRAGMA max_memory = '256MB'")
            con.execute("PRAGMA threads = 2")
            pq_glob = str(parquet_file / "**" / "*.parquet") if parquet_file.is_dir() else str(parquet_file)
            q = f"""
            WITH ranked AS (
                SELECT 
                    TRIM(b.symbol) as symbol,
                    CAST(b.trade_date AS DATE) as trade_date,
                    COALESCE(b.adj_close, b.close) as close,
                    b.deliv_pct as deliv_pct,
                    ROW_NUMBER() OVER (
                        PARTITION BY TRIM(b.symbol), CAST(b.trade_date AS DATE)
                        ORDER BY CASE b.series 
                             WHEN 'EQ' THEN 0 
                             WHEN 'BE' THEN 1 
                             WHEN 'BZ' THEN 2 
                             WHEN 'SM' THEN 3 
                             WHEN 'ST' THEN 4 
                             WHEN 'SZ' THEN 5 
                             WHEN 'RR' THEN 6 
                             WHEN 'IV' THEN 7 
                             ELSE 99 END
                    ) as rn
                FROM read_parquet('{pq_glob}', union_by_name=true) b
                WHERE b.series IN ('EQ', 'BE', 'BZ', 'SM', 'ST', 'SZ', 'RR', 'IV')
                  AND b.year >= {_min_year}
                  AND NOT b.symbol LIKE '%-RE%'
                  AND NOT b.symbol LIKE '%-RE1%'
                  AND NOT b.symbol LIKE '%-RE2%'
            )
            SELECT symbol, trade_date, close, deliv_pct FROM ranked WHERE rn = 1 ORDER BY trade_date ASC
            """
            df_master = con.execute(q).df()
            con.close()

            # Purge non-equity instruments (ETFs, Rights Entitlements) while protecting active theme constituents
            try:
                from etf_util import is_etf_or_re
                active_theme_syms = set()
                ms_path = Path(output_dir) / "market_status" / "market_status_latest.json"
                if ms_path.exists():
                    try:
                        with open(ms_path) as ms_f:
                            ms_data = json.load(ms_f)
                            for val in ms_data.values():
                                for t_list in (val.get("above") or [], val.get("below") or [], val.get("new_stock") or []):
                                    for t in t_list:
                                        clean_t = t.replace(".NS", "").strip().upper()
                                        active_theme_syms.add(clean_t)
                    except Exception:
                        pass

                def should_purge(sym: str) -> bool:
                    s = str(sym).strip().upper()
                    if s in active_theme_syms:
                        return False
                    return is_etf_or_re(s)

                df_master = df_master[~df_master["symbol"].astype(str).map(should_purge)]
            except Exception as e:
                print(f"    (Notice: ETF/RE filtering skipped in export_constituent_performance: {e})")

            # Apply symbol change resolution using fast dictionary map over unique tickers
            try:
                from symbol_change_util import get_terminal_symbol_map
                terminal_map = get_terminal_symbol_map()
                unique_syms = df_master["symbol"].unique()
                sym_map = {s: terminal_map.get(str(s).strip().upper(), str(s).strip().upper()) for s in unique_syms}
                df_master["symbol"] = df_master["symbol"].map(sym_map)
                # Re-purge to catch any legacy ETF tickers that mapped to terminal ETFs (e.g. PSUBANKICI -> PSUBNKIETF)
                df_master = df_master[~df_master["symbol"].astype(str).map(should_purge)]
            except Exception as e:
                print(f"    (Notice: symbol change resolution skipped in export_constituent_performance: {e})")

            df_master = df_master.drop_duplicates(subset=["symbol", "trade_date"], keep="last")
            df_master["symbol_ns"] = df_master["symbol"].astype(str).apply(lambda s: s if s.endswith(".NS") else f"{s}.NS")

            _td_ser = pd.to_datetime(df_master["trade_date"])
            if hasattr(_td_ser.dt, "tz") and _td_ser.dt.tz is not None:
                _td_ser = _td_ser.dt.tz_localize(None)
            _max_td = _td_ser.max()

            if "deliv_pct" in df_master.columns and pd.notna(_max_td):
                for _, _dr in df_master[_td_ser == _max_td].iterrows():
                    _dp = _dr.get("deliv_pct")
                    if _dp is not None and pd.notna(_dp):
                        _dp_f = float(_dp)
                        if 0.0 <= _dp_f <= 100.0:
                            latest_deliv_map[_dr["symbol_ns"]] = round(_dp_f, 2)

            if pd.notna(_max_td):
                try:
                    _max_td_str = str(_max_td.date())
                    _tmap = locals().get("terminal_map")
                    _purge_fn = locals().get("should_purge")
                    deliv_micro_map = compute_delivery_micro_from_parquet(
                        parquet_file,
                        max_date_str=_max_td_str,
                        terminal_map=_tmap,
                        should_purge=_purge_fn,
                        hist_limit=10,
                        threshold=60.0,
                    )
                except Exception as _dm_err:
                    print(f"    (Notice: deliv_micro_map calculation skipped: {_dm_err})")

            df_pivot = df_master.pivot(index="trade_date", columns="symbol_ns", values="close").sort_index()
            df_pivot.index = pd.to_datetime(df_pivot.index)
            if hasattr(df_pivot.index, 'tz') and df_pivot.index.tz is not None:
                df_pivot.index = df_pivot.index.tz_localize(None)
            has_series = True
            is_adjusted = True
            print("    (DuckDB stream & series-aware dedup applied — strictly equity series retained)")
        except Exception as _duck_err:
            print(f"    (Notice: DuckDB extract fallback to pandas: {_duck_err})")
            df_pivot = None

        if df_pivot is None:
            _want_cols_adj = ["symbol", "trade_date", "adj_close", "series"]
            _want_cols_raw = ["symbol", "trade_date", "close", "series"]

            if parquet_file.is_dir():
                # Partitioned dataset — read per-partition to avoid int8 overflow
                import glob as _glob
                import datetime as _dt
                _min_year = _dt.date.today().year - 5
                _all_parts = sorted(_glob.glob(str(parquet_file / "**" / "*.parquet"), recursive=True))
                _parts = [p for p in _all_parts if not any(f"year={y}" in p for y in range(2000, _min_year))]
                if _parts:
                    _frames = []
                    for _pf in _parts:
                        try:
                            _df_tmp = pd.read_parquet(_pf, columns=_want_cols_adj)
                            _df_tmp = _df_tmp.rename(columns={"adj_close": "close"})
                            _frames.append(_df_tmp)
                            is_adjusted = True
                        except Exception:
                            try:
                                _df_tmp = pd.read_parquet(_pf, columns=["symbol", "trade_date", "adj_close"])
                                _df_tmp = _df_tmp.rename(columns={"adj_close": "close"})
                                _frames.append(_df_tmp)
                                is_adjusted = True
                            except Exception:
                                try:
                                    _frames.append(pd.read_parquet(_pf, columns=_want_cols_raw))
                                except Exception:
                                    _frames.append(pd.read_parquet(_pf, columns=["symbol", "trade_date", "close"]))
                    df_master = pd.concat(_frames, ignore_index=True)
                    has_series = "series" in df_master.columns
                else:
                    try:
                        df_master = pd.read_parquet(parquet_file, columns=["symbol", "trade_date", "adj_close"])
                        df_master = df_master.rename(columns={"adj_close": "close"})
                        is_adjusted = True
                    except Exception:
                        df_master = pd.read_parquet(parquet_file, columns=["symbol", "trade_date", "close"])
            else:
                # Single file
                try:
                    df_master = pd.read_parquet(parquet_file, columns=_want_cols_adj)
                    df_master = df_master.rename(columns={"adj_close": "close"})
                    has_series = True
                    is_adjusted = True
                except Exception:
                    try:
                        df_master = pd.read_parquet(parquet_file, columns=["symbol", "trade_date", "adj_close"])
                        df_master = df_master.rename(columns={"adj_close": "close"})
                        is_adjusted = True
                    except Exception:
                        try:
                            df_master = pd.read_parquet(parquet_file, columns=_want_cols_raw)
                            has_series = True
                        except Exception:
                            df_master = pd.read_parquet(parquet_file, columns=["symbol", "trade_date", "close"])

            # Apply symbol change resolution to unify historical ticker renames
            try:
                from symbol_change_util import get_terminal_symbol_map
                terminal_map = get_terminal_symbol_map()
                df_master["symbol"] = df_master["symbol"].astype(str).str.strip().str.upper().map(lambda s: terminal_map.get(s, s))
            except Exception as e:
                print(f"    (Notice: symbol change resolution skipped in export_constituent_performance: {e})")

            df_master["symbol_ns"] = df_master["symbol"].astype(str).apply(lambda s: s if s.endswith(".NS") else f"{s}.NS")

            # Prefer EQ series when multiple series (EQ, BL, P1, T0, etc.) exist for the
            # same (symbol, date).  Block-deal (BL) and auction (P1) close prices differ
            # from the regular EQ close — using them silently corrupts 1D/1W returns.
            if has_series:
                # Strictly filter to equity series (EQ, BE, BZ for Mainboard, SM, ST, SZ for SME) to purge debt/bond
                # instruments (N1-N9, NC, Y*, Z*, etc.) which trade at debt face values (₹1,000+) and corrupt equity price histories (e.g. TATACAP).
                equity_series = ["EQ", "BE", "BZ", "SM", "ST", "SZ"]
                df_master = df_master[df_master["series"].isin(equity_series)]
                df_master = df_master[~df_master["symbol"].str.contains("-RE", na=False)]
                try:
                    from etf_util import is_etf_or_re
                    df_master = df_master[~df_master["symbol"].astype(str).map(is_etf_or_re)]
                except Exception:
                    pass
                _series_priority = {"EQ": 0, "BE": 1, "BZ": 2, "SM": 3, "ST": 4, "SZ": 5}
                df_master["_sprio"] = df_master["series"].map(lambda s: _series_priority.get(s, 99) if isinstance(s, str) else 99)
                df_master = df_master.sort_values(["symbol_ns", "trade_date", "_sprio"])
                df_master = df_master.drop_duplicates(subset=["symbol_ns", "trade_date"], keep="first")
                df_master = df_master.drop(columns=["_sprio", "series"])
                print(f"    (Series-aware dedup applied — strictly equity series {equity_series} retained)")
            else:
                df_master = df_master.drop_duplicates(subset=["symbol_ns", "trade_date"])
            df_pivot = df_master.pivot(index="trade_date", columns="symbol_ns", values="close").sort_index()
            df_pivot.index = pd.to_datetime(df_pivot.index)
            if hasattr(df_pivot.index, 'tz') and df_pivot.index.tz is not None:
                df_pivot.index = df_pivot.index.tz_localize(None)

        # Corporate actions adjustment: Apply safe verification & SME fallback via corporate_actions_util.
        # The distance-minimization guardrail ensures already-adjusted series are skipped (preventing double adjustment),
        # while ensuring unadjusted SME stocks (e.g. ORIANA, CHAVDA) receive their required splits/bonuses.
        print("    Applying corporate action verification & fallback via corporate_actions_util...")
        try:
            from corporate_actions_util import apply_corporate_actions_pandas
            df_pivot = apply_corporate_actions_pandas(df_pivot)
        except Exception as e:
            print(f"    WARN: Failed to apply corporate actions to df_pivot: {e}")

        # Load Nifty 50 for Relative Strength calculations
        nifty_paths = [
            source_dir / "market_breadth_nifty50.csv",
            source_dir / "breadth" / "market_breadth_nifty50.csv",
            source_dir / "market_breadth_nifty50.json",
            source_dir / "breadth" / "market_breadth_nifty50.json",
            Path("/home/ubuntu/nifty-breadth/market_breadth_nifty50.csv"),
            Path("/Users/sumeetdas/Projects/nifty-breadth/market_breadth_nifty50.csv"),
        ]
        nifty_ser = None
        for n_path in nifty_paths:
            if n_path.exists():
                try:
                    if n_path.suffix == ".json":
                        with open(n_path) as f:
                            b_data = json.load(f)
                        b_df = pd.DataFrame(b_data)
                    else:
                        b_df = pd.read_csv(n_path)
                    if not b_df.empty and 'Index_Close' in b_df.columns:
                        b_df['Date'] = pd.to_datetime(b_df['Date'])
                        nifty_ser = b_df.set_index('Date')['Index_Close'].dropna()
                        break
                except Exception as e:
                    print(f"  WARN Failed to load Nifty baseline from {n_path}: {e}")

        nifty_latest = float(nifty_ser.iloc[-1]) if nifty_ser is not None and len(nifty_ser) >= 1 else 0
        nifty_5d = float(nifty_ser.iloc[-6]) if nifty_ser is not None and len(nifty_ser) >= 6 else 0
        nifty_10d = float(nifty_ser.iloc[-11]) if nifty_ser is not None and len(nifty_ser) >= 11 else 0
        nifty_20d = float(nifty_ser.iloc[-21]) if nifty_ser is not None and len(nifty_ser) >= 21 else 0
        nifty_50d = float(nifty_ser.iloc[-51]) if nifty_ser is not None and len(nifty_ser) >= 51 else 0

        # Pre-align Nifty with df_pivot for ultra-fast vectorized RS calculations
        nifty_aligned = nifty_ser.reindex(df_pivot.index).ffill() if (nifty_ser is not None and not nifty_ser.empty) else None

        latest_date = df_pivot.index[-1]
        periods = {
            "1D": 1,
            "1W": 7,
            "1M": 30,
            "3M": 90,
            "6M": 180,
            "YTD": None,
            "1Y": 365,
            "3Y": 365 * 3,
            "5Y": 365 * 5,
        }

        result = {}
        raw_scores = {}

        for col in df_pivot.columns:
            ser = df_pivot[col].dropna()
            if ser.empty:
                continue
            curr_price = float(ser.iloc[-1])
            if curr_price <= 0:
                continue

            listing_days = int(len(ser))
            is_ipo = bool(listing_days < 252)

            above_50sma = None
            if listing_days >= 50:
                sma_50 = float(ser.iloc[-50:].mean())
                if pd.notna(sma_50) and sma_50 > 0:
                    above_50sma = bool(curr_price > sma_50)

            _dm = deliv_micro_map.get(col)
            c_row = {
                "listing_days": listing_days,
                "is_ipo": is_ipo,
                "above_50sma": above_50sma,
                "deliv_pct": _dm["deliv_pct"] if _dm is not None else latest_deliv_map.get(col),
                "deliv_streak": _dm["deliv_streak"] if _dm is not None else None,
                "deliv_hist": _dm["deliv_hist"] if _dm is not None else None,
                "vol_surge": _dm["vol_surge"] if _dm is not None else None,
                "deliv_surge": _dm["deliv_surge"] if _dm is not None else None,
            }
            for p_name, days in periods.items():
                if p_name == "1D":
                    # Official NSE 1D return: (CLOSE_PRICE - PREV_CLOSE) / PREV_CLOSE * 100
                    # Strictly compares latest session close against the immediately preceding session close (including Muhurat trading)
                    if len(ser) >= 2:
                        prev_p = float(ser.iloc[-2])
                        if prev_p > 0 and pd.notna(prev_p):
                            ret_1d = round(((curr_price - prev_p) / prev_p) * 100, 2)
                            c_row["1D"] = 0.0 if ret_1d == 0 else ret_1d
                        else:
                            c_row["1D"] = None
                    else:
                        c_row["1D"] = None
                elif p_name == "YTD":
                    ytd_target = pd.Timestamp(year=latest_date.year - 1, month=12, day=31)
                    idx = ser.index.searchsorted(ytd_target, side="right") - 1
                    if idx >= 0:
                        past_p = float(ser.iloc[idx])
                        c_row["YTD"] = round(((curr_price - past_p) / past_p) * 100, 2) if past_p > 0 else None
                    else:
                        c_row["YTD"] = None
                else:
                    target_d = latest_date - timedelta(days=days)
                    idx = ser.index.searchsorted(target_d, side="right") - 1
                    if idx >= 0:
                        past_p = float(ser.iloc[idx])
                        c_row[p_name] = round(((curr_price - past_p) / past_p) * 100, 2) if past_p > 0 else None
                    else:
                        c_row[p_name] = None

            # Relative Strength against Nifty 50
            for num_days, label in [(6, "RS (5D)"), (11, "RS (10D)"), (21, "RS (20D)"), (51, "RS (50D)")]:
                nifty_past = nifty_5d if num_days == 6 else (nifty_10d if num_days == 11 else (nifty_20d if num_days == 21 else nifty_50d))
                if nifty_latest > 0 and nifty_past > 0 and len(ser) >= num_days:
                    past_p = float(ser.iloc[-num_days])
                    if past_p > 0:
                        curr_ratio = curr_price / nifty_latest
                        past_ratio = past_p / nifty_past
                        rs_val = ((curr_ratio - past_ratio) / past_ratio) * 100
                        c_row[label] = round(rs_val, 2) if pd.notna(rs_val) else None
                    else:
                        c_row[label] = None
                else:
                    c_row[label] = None

            # IBD RS 4-Quarter Weighted Score
            # Q1 (63 trading days), Q2 (126 trading days), Q3 (189 trading days), Q4 (252 trading days)
            q1_ret, q2_ret, q3_ret, q4_ret = None, None, None, None
            if listing_days >= 64:
                p_q1 = float(ser.iloc[-64])
                if p_q1 > 0:
                    q1_ret = ((curr_price - p_q1) / p_q1) * 100
            if listing_days >= 127:
                p_q2 = float(ser.iloc[-127])
                if p_q2 > 0:
                    q2_ret = ((curr_price - p_q2) / p_q2) * 100
            if listing_days >= 190:
                p_q3 = float(ser.iloc[-190])
                if p_q3 > 0:
                    q3_ret = ((curr_price - p_q3) / p_q3) * 100
            if listing_days >= 253:
                p_q4 = float(ser.iloc[-253])
                if p_q4 > 0:
                    q4_ret = ((curr_price - p_q4) / p_q4) * 100

            rs_raw = None
            if q1_ret is not None and q2_ret is not None and q3_ret is not None and q4_ret is not None:
                rs_raw = (0.4 * q1_ret) + (0.2 * q2_ret) + (0.2 * q3_ret) + (0.2 * q4_ret)
            elif q1_ret is not None and q2_ret is not None and q3_ret is not None:
                rs_raw = (0.5 * q1_ret) + (0.25 * q2_ret) + (0.25 * q3_ret)
            elif q1_ret is not None and q2_ret is not None:
                rs_raw = (0.6 * q1_ret) + (0.4 * q2_ret)
            elif q1_ret is not None:
                rs_raw = 1.0 * q1_ret

            c_row["rs_raw_score"] = round(rs_raw, 2) if rs_raw is not None else None
            if rs_raw is not None:
                raw_scores[col] = rs_raw

            # Absolute RS Line vs Nifty 50 & 52-Week Lead Breakout Detection
            rs_52w_high = False
            price_52w_high = False
            rs_lead = False
            rs_dist_pct = None
            price_dist_pct = None

            if nifty_aligned is not None:
                n_sub = nifty_aligned.loc[ser.index].dropna()
                if len(n_sub) >= 20:
                    s_sub = ser.loc[n_sub.index]
                    rs_line = (s_sub / n_sub) * 1000.0
                    lookback_len = min(252, len(rs_line))
                    
                    rs_curr = float(rs_line.iloc[-1])
                    price_curr = float(s_sub.iloc[-1])
                    
                    if lookback_len > 1:
                        rs_prior_max = float(rs_line.iloc[-lookback_len:-1].max())
                        price_prior_max = float(s_sub.iloc[-lookback_len:-1].max())
                        
                        rs_52w_high = bool(rs_curr >= rs_prior_max)
                        price_52w_high = bool(price_curr >= price_prior_max)
                        # RS Lead: RS line is at/above 52W high while stock price is at least 0.5% below its 52W high
                        rs_lead = bool(rs_52w_high and price_curr < price_prior_max * 0.995)
                        
                        if rs_prior_max > 0:
                            rs_dist_pct = round(((rs_curr - rs_prior_max) / rs_prior_max) * 100, 2)
                        if price_prior_max > 0:
                            price_dist_pct = round(((price_curr - price_prior_max) / price_prior_max) * 100, 2)

            c_row["rs_line_52w_high"] = rs_52w_high
            c_row["price_52w_high"] = price_52w_high
            c_row["rs_lead_breakout"] = rs_lead
            c_row["rs_dist_52w_pct"] = rs_dist_pct
            c_row["price_dist_52w_pct"] = price_dist_pct

            result[col] = c_row

        # Calculate Percentile-Ranked IBD RS Rating (1-99)
        if raw_scores:
            score_series = pd.Series(raw_scores)
            ranks = score_series.rank(pct=True, method="average")
            rs_ratings = (ranks * 98).round().astype(int) + 1
            for sym, rating in rs_ratings.items():
                if sym in result:
                    result[sym]["ibd_rs_rating"] = int(np.clip(rating, 1, 99))

        for sym, r in result.items():
            if "ibd_rs_rating" not in r:
                r["ibd_rs_rating"] = None

        # Index legacy/historical symbols via terminal symbol map so querying old or new symbol resolves
        try:
            from symbol_change_util import get_terminal_symbol_map
            term_map = get_terminal_symbol_map()
            aliased_count = 0
            for old_sym, new_sym in term_map.items():
                if should_purge(old_sym) or should_purge(new_sym):
                    continue
                new_key = f"{new_sym}.NS"
                old_key = f"{old_sym}.NS"
                if new_key in result and old_key not in result:
                    result[old_key] = result[new_key]
                    aliased_count += 1
                if new_sym in result and old_sym not in result:
                    result[old_sym] = result[new_sym]
            print(f"    (Aliased {aliased_count} legacy symbols in constituent performance for seamless resolution)")
        except Exception as e:
            print(f"    (Notice: symbol change aliasing skipped in export_constituent_performance: {e})")

        with open(out_file, "w") as f:
            json.dump(result, f, separators=(",", ":"))

        _export_ipo_cohort_outputs(
            df_pivot=df_pivot,
            parquet_file=parquet_file,
            output_dir=output_dir,
            result=result,
            terminal_map=locals().get("terminal_map"),
        )

        ytd_valid = sum(1 for r in result.values() if r.get("YTD") is not None)
        rs20_valid = sum(1 for r in result.values() if r.get("RS (20D)") is not None)
        ibd_valid = sum(1 for r in result.values() if r.get("ibd_rs_rating") is not None)
        rs_lead_count = sum(1 for r in result.values() if r.get("rs_lead_breakout") is True)
        ipo_count = sum(1 for r in result.values() if r.get("is_ipo") is True)
        sma50_valid = sum(1 for r in result.values() if r.get("above_50sma") is not None)
        deliv_valid = sum(1 for r in result.values() if r.get("deliv_pct") is not None)
        deliv_streak_ge2 = sum(1 for r in result.values() if (r.get("deliv_streak") or 0) >= 2)
        print(f"  OK   constituent_performance_latest.json ({len(result)} stocks | IBD RS valid: {ibd_valid} | 50SMA valid: {sma50_valid} | Deliv% valid: {deliv_valid} | Deliv 2D+>=60%: {deliv_streak_ge2} | RS Lead Breakouts: {rs_lead_count} | IPOs: {ipo_count} | YTD valid: {ytd_valid})")
    except Exception as e:
        print(f"  ERR  Calculating constituent performance: {e}")
        export_json_file(output_dir, source_dir, "constituent_performance_latest.json", "constituent_performance", "constituent_performance_latest.json")


def generate_manifest(output_dir: Path):
    """Generate a manifest of all available data files for the frontend."""
    breadth_dir = output_dir / "breadth"
    manifest = {"breadth": [], "has_performance": False, "has_market_status": False, "has_constituent_perf": False}

    if breadth_dir.exists():
        for f in sorted(breadth_dir.glob("*.json")):
            manifest["breadth"].append(f.stem)

    manifest["has_performance"] = (output_dir / "performance" / "performance_summary.json").exists()
    manifest["has_market_status"] = (output_dir / "market_status" / "market_status_latest.json").exists()
    manifest["has_constituent_perf"] = (output_dir / "constituent_performance" / "constituent_performance_latest.json").exists()

    manifest_path = output_dir / "manifest.json"
    with open(manifest_path, "w") as f:
        json.dump(manifest, f, indent=2)
    print(f"  OK   manifest.json ({len(manifest['breadth'])} breadth files)")


def export_stock_search_index(output_dir: Path):
    """Build a reverse index: ticker → [themes/sectors it belongs to].
    
    Reads market_status_latest.json (already exported) and config.ts (for id/category mapping)
    to produce a compact JSON that powers the global stock search on the frontend.
    """
    import re
    
    search_dir = output_dir / "search"
    search_dir.mkdir(parents=True, exist_ok=True)
    
    # 1. Load market status
    ms_path = output_dir / "market_status" / "market_status_latest.json"
    if not ms_path.exists():
        print("  SKIP stock_search_index.json (market_status not found)")
        return
    
    with open(ms_path) as f:
        market_status = json.load(f)
    
    # 2. Build id→{title, category} from config.ts
    config_path = Path(__file__).parent.parent / "lib" / "config.ts"
    id_to_meta: dict = {}
    if config_path.exists():
        content = config_path.read_text()
        # Match patterns like: id: "breadth_theme_paints", title: "Paints", ... category: "industries"
        for match in re.finditer(
            r'id:\s*"([^"]+)",\s*title:\s*"([^"]+)",\s*description:\s*"[^"]*",\s*dataFile:\s*"[^"]*",\s*category:\s*"([^"]+)"',
            content
        ):
            id_to_meta[match.group(2)] = {
                "id": match.group(1),
                "title": match.group(2),
                "category": match.group(3),
            }
    
    # 3. Also try case-insensitive matching for sector names like "NIFTY AUTO" → "Nifty Auto"
    title_lower_map = {k.lower(): v for k, v in id_to_meta.items()}
    
    # 4. Build reverse index: ticker → [theme entries]
    reverse_index: dict = {}  # ticker_clean → [{id, title, category}]
    
    for theme_name, entry in market_status.items():
        # Resolve theme_name to config meta
        meta = id_to_meta.get(theme_name)
        if not meta:
            meta = title_lower_map.get(theme_name.lower())
        if not meta:
            # Try partial matches for sectors (e.g. "NIFTY AUTO" → find "Nifty Auto")
            for config_title, config_meta in id_to_meta.items():
                if config_title.upper() == theme_name.upper():
                    meta = config_meta
                    break
        
        if not meta:
            continue  # Skip themes with no config mapping
        
        theme_entry = {"id": meta["id"], "title": meta["title"], "category": meta["category"]}
        
        all_tickers = entry.get("above", []) + entry.get("below", []) + entry.get("new_stock", [])
        for ticker in all_tickers:
            clean = ticker.replace(".NS", "").replace(".BO", "")
            if clean not in reverse_index:
                reverse_index[clean] = []
            if theme_entry not in reverse_index[clean]:
                reverse_index[clean].append(theme_entry)

    # 4.1 Index legacy aliases so searching for former symbols (e.g. HEG, SANGINITA) still resolves
    try:
        from symbol_change_util import load_symbol_changes
        changes = load_symbol_changes()
        for c in changes:
            old_s = c.get("old_symbol")
            new_s = c.get("new_symbol")
            if new_s in reverse_index and old_s and old_s not in reverse_index:
                reverse_index[old_s] = reverse_index[new_s]
    except Exception:
        pass

    # 5. Sort tickers alphabetically and write
    sorted_index = dict(sorted(reverse_index.items()))
    
    out_path = search_dir / "stock_search_index.json"
    with open(out_path, "w") as f:
        json.dump(sorted_index, f, indent=2)
    
    print(f"  OK   stock_search_index.json ({len(sorted_index)} tickers)")


def compute_and_export_ema_stretch_universe(
    output_dir: Path,
    chosen_pq: Path,
    high_items: list,
    low_items: list,
    latest_date: str,
    cpr_lookup: dict,
    sym_to_themes: dict,
    terminal_map: dict,
    sec_bands: dict,
    is_etf_or_re,
):
    """
    Computes 9-Cell Multi-Timeframe EMA Stretch Matrix (Daily, Weekly, Monthly x EMA 10, 20, 50)
    normalized by Wilder's ATR-14 with directional percentiles (+Pxx / -Pxx),
    kinetic vectors (velocity, exhaustion hook), landing zones, and SBS/tail metrics.
    Enriches high_items and low_items, and exports data/market_status/ema_stretch_universe.json.
    """
    if not chosen_pq:
        print("  Notice: Master parquet not found, skipping EMA Stretch Matrix calculation.")
        return

    print("  Calculating Multi-Timeframe EMA Stretch Matrix & Kinetic Universe...")
    try:
        import duckdb
        import polars as pl
        from datetime import datetime

        con = duckdb.connect()
        con.execute("PRAGMA max_memory = '256MB'")
        con.execute("PRAGMA threads = 2")
        pq_pattern = f"{chosen_pq}/**/*.parquet" if chosen_pq.is_dir() else str(chosen_pq)

        has_sym_map = False
        if terminal_map:
            try:
                con.execute("CREATE OR REPLACE TEMP TABLE stretch_sym_map (old_symbol VARCHAR, new_symbol VARCHAR)")
                con.executemany("INSERT INTO stretch_sym_map VALUES (?, ?)", list(terminal_map.items()))
                has_sym_map = True
            except Exception:
                pass

        sym_expr = "COALESCE(m.new_symbol, TRIM(b.symbol))" if has_sym_map else "TRIM(b.symbol)"
        sym_join = "LEFT JOIN stretch_sym_map m ON TRIM(b.symbol) = m.old_symbol" if has_sym_map else ""

        ca_join = ""
        ca_factor_expr = "1.0"
        try:
            from corporate_actions_util import register_corporate_actions_duckdb
            register_corporate_actions_duckdb(con)
            ca_join = """
            LEFT JOIN corporate_action_intervals cai
              ON TRIM(b.symbol) = cai.symbol
             AND CAST(b.trade_date AS DATE) >= cai.start_date
             AND CAST(b.trade_date AS DATE) <= cai.end_date
            """
            ca_factor_expr = "COALESCE(cai.adj_factor, 1.0)"
        except Exception:
            pass

        # Check for pre-adjusted columns in master parquet
        pq_cols = set(c[0] for c in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{pq_pattern}', union_by_name=true) LIMIT 1").fetchall())
        has_adj = "adj_close" in pq_cols

        adj_open_expr = f"COALESCE(b.adj_open, b.open * {ca_factor_expr})" if has_adj else f"b.open * {ca_factor_expr}"
        adj_high_expr = f"COALESCE(b.adj_high, b.high * {ca_factor_expr})" if has_adj else f"b.high * {ca_factor_expr}"
        adj_low_expr = f"COALESCE(b.adj_low, b.low * {ca_factor_expr})" if has_adj else f"b.low * {ca_factor_expr}"
        adj_close_expr = f"COALESCE(b.adj_close, b.close * {ca_factor_expr})" if has_adj else f"b.close * {ca_factor_expr}"

        # 1. Daily Query (450 days warmup for 252 rolling bars)
        q_d = f"""
        SELECT 
            {sym_expr} as symbol,
            STRFTIME(CAST(b.trade_date AS DATE), '%Y-%m-%d') as trade_date,
            {adj_open_expr} as open,
            {adj_high_expr} as high,
            {adj_low_expr} as low,
            {adj_close_expr} as close,
            b.volume,
            b.series
        FROM read_parquet('{pq_pattern}', union_by_name=true) b
        {sym_join}
        {ca_join}
        WHERE b.series IN ('EQ', 'BE', 'BZ', 'SM')
          AND b.trade_date >= (CAST('{latest_date}' AS DATE) - INTERVAL 450 DAY)
        ORDER BY symbol, trade_date ASC
        """
        d_df = con.execute(q_d).pl()

        # 2. Weekly Query (1500 days warmup for 104 rolling weekly bars)
        q_w = f"""
        SELECT 
            {sym_expr} as symbol,
            DATE_TRUNC('week', CAST(b.trade_date AS DATE)) as period_start,
            ARG_MIN({adj_open_expr}, CAST(b.trade_date AS DATE)) as open,
            MAX({adj_high_expr}) as high,
            MIN({adj_low_expr}) as low,
            ARG_MAX({adj_close_expr}, CAST(b.trade_date AS DATE)) as close
        FROM read_parquet('{pq_pattern}', union_by_name=true) b
        {sym_join}
        {ca_join}
        WHERE b.series IN ('EQ', 'BE', 'BZ', 'SM')
          AND b.trade_date >= (CAST('{latest_date}' AS DATE) - INTERVAL 1500 DAY)
        GROUP BY {sym_expr}, DATE_TRUNC('week', CAST(b.trade_date AS DATE))
        ORDER BY symbol, period_start ASC
        """
        w_df = con.execute(q_w).pl()

        # 3. Monthly Query (Full history for complete EMA 50 mathematical convergence)
        q_m = f"""
        SELECT 
            {sym_expr} as symbol,
            DATE_TRUNC('month', CAST(b.trade_date AS DATE)) as period_start,
            ARG_MIN({adj_open_expr}, CAST(b.trade_date AS DATE)) as open,
            MAX({adj_high_expr}) as high,
            MIN({adj_low_expr}) as low,
            ARG_MAX({adj_close_expr}, CAST(b.trade_date AS DATE)) as close
        FROM read_parquet('{pq_pattern}', union_by_name=true) b
        {sym_join}
        {ca_join}
        WHERE b.series IN ('EQ', 'BE', 'BZ', 'SM')
        GROUP BY {sym_expr}, DATE_TRUNC('month', CAST(b.trade_date AS DATE))
        ORDER BY symbol, period_start ASC
        """
        m_df = con.execute(q_m).pl()

        con.close()

        def compute_timeframe_metrics(df, is_daily=False):
            date_col = "trade_date" if "trade_date" in df.columns else "period_start"
            df = df.unique(subset=["symbol", date_col], keep="last")
            df = df.sort(["symbol", date_col])
            df = df.with_columns(
                pl.col("close").shift(1).over("symbol").alias("prev_close"),
                pl.col("close").ewm_mean(span=8, adjust=False).over("symbol").alias("ema_8"),
                pl.col("close").ewm_mean(span=8, adjust=False).over("symbol").alias("ema_10"),
                pl.col("close").ewm_mean(span=20, adjust=False).over("symbol").alias("ema_20"),
                pl.col("close").ewm_mean(span=50, adjust=False).over("symbol").alias("ema_50"),
            )
            df = df.with_columns(
                pl.max_horizontal(
                    pl.col("high") - pl.col("low"),
                    (pl.col("high") - pl.col("prev_close")).abs(),
                    (pl.col("low") - pl.col("prev_close")).abs()
                ).alias("tr")
            )
            df = df.with_columns(
                pl.col("tr").ewm_mean(alpha=1.0 / 14.0, adjust=False).over("symbol").alias("atr_14")
            )
            # Safe division guarded against atr_14 <= 0
            safe_atr = pl.when(pl.col("atr_14") > 0).then(pl.col("atr_14")).otherwise(pl.lit(None))
            df = df.with_columns(
                ((pl.col("close") - pl.col("ema_8")) / safe_atr).alias("s_8"),
                ((pl.col("close") - pl.col("ema_8")) / safe_atr).alias("s_10"),
                ((pl.col("close") - pl.col("ema_20")) / safe_atr).alias("s_20"),
                ((pl.col("close") - pl.col("ema_50")) / safe_atr).alias("s_50"),
            )
            if is_daily:
                df = df.with_columns(
                    pl.col("close").rolling_mean(window_size=20, min_samples=1).over("symbol").alias("bb_mid"),
                    pl.col("close").rolling_std(window_size=20, min_samples=1).over("symbol").alias("bb_std"),
                    pl.col("s_20").diff().over("symbol").alias("ds_20")
                )
                df = df.with_columns(
                    (pl.col("bb_mid") + 2.0 * pl.col("bb_std")).alias("bb_upper"),
                    (pl.col("bb_mid") - 2.0 * pl.col("bb_std")).alias("bb_lower"),
                    (pl.col("ema_20") + 1.5 * pl.col("atr_14")).alias("kc_upper"),
                    (pl.col("ema_20") - 1.5 * pl.col("atr_14")).alias("kc_lower"),
                    pl.col("ds_20").ewm_mean(span=3, adjust=False).over("symbol").alias("velocity")
                )
                df = df.with_columns(
                    ((pl.col("bb_upper") < pl.col("kc_upper")) & (pl.col("bb_lower") > pl.col("kc_lower"))).cast(pl.Int32).alias("is_squeeze_bar")
                )
            return df

        d_df = compute_timeframe_metrics(d_df, is_daily=True)
        w_df = compute_timeframe_metrics(w_df, is_daily=False)
        m_df = compute_timeframe_metrics(m_df, is_daily=False)

        def build_cell(curr_val, hist_vals, min_bars=20, ema_val=None):
            if curr_val is None or np.isnan(curr_val) or np.isinf(curr_val) or len(hist_vals) < min_bars:
                val_abs = round(float(abs(curr_val)), 1) if (curr_val is not None and not np.isnan(curr_val) and not np.isinf(curr_val)) else 0.0
                val_str = f"{int(val_abs)}" if val_abs.is_integer() else f"{val_abs:.1f}"
                is_ab = bool(curr_val >= 0) if (curr_val is not None and not np.isnan(curr_val) and not np.isinf(curr_val)) else False
                return {
                    "stretch_atr": val_abs,
                    "percentile": None,
                    "percentile_str": "IPO",
                    "is_above": is_ab,
                    "formatted": f"{val_str} ATR{' *' if is_ab else ''}  IPO",
                    "color_tier": "ipo",
                    "ema_val": ema_val
                }
            is_above = bool(curr_val >= 0)
            val_abs = round(float(abs(curr_val)), 1)
            val_str = f"{int(val_abs)}" if val_abs.is_integer() else f"{val_abs:.1f}"

            if is_above:
                pos_hist = [v for v in hist_vals if v is not None and not np.isnan(v) and not np.isinf(v) and v >= 0]
                if len(pos_hist) < 5:
                    pct = 50
                else:
                    pct = int(np.round(np.mean([v <= curr_val for v in pos_hist]) * 100))
                pct = max(1, min(100, pct))
                p_str = f"+P{pct}"
                formatted = f"{val_str} ATR *  {p_str}"
                tier = "extreme_pos" if pct >= 95 else ("pos" if pct >= 50 else "neutral")
            else:
                neg_hist = [abs(v) for v in hist_vals if v is not None and not np.isnan(v) and not np.isinf(v) and v < 0]
                if len(neg_hist) < 5:
                    pct = 50
                else:
                    pct = int(np.round(np.mean([v <= val_abs for v in neg_hist]) * 100))
                pct = max(1, min(100, pct))
                p_str = f"-P{pct}"
                formatted = f"{val_str} ATR  {p_str}"
                tier = "extreme_neg" if pct >= 70 else "neg"

            return {
                "stretch_atr": val_abs,
                "percentile": pct,
                "percentile_str": p_str,
                "is_above": is_above,
                "formatted": formatted,
                "color_tier": tier,
                "ema_val": ema_val
            }

        # Partition by symbol
        d_parts = d_df.partition_by("symbol", as_dict=True)
        w_parts = w_df.partition_by("symbol", as_dict=True)
        m_parts = m_df.partition_by("symbol", as_dict=True)

        def extract_cells_for_tf(parts, lookback=252):
            tf_data = {}
            for (sym,), sub in parts.items():
                if len(sub) < 1:
                    continue
                latest_row = sub[-1]
                hist = sub[-lookback:]
                cells = {}
                for p in [8, 20, 50]:
                    c_val = latest_row[f"s_{p}"][0]
                    c_hist = hist[f"s_{p}"].to_list()
                    ema_raw = latest_row[f"ema_{p}"][0]
                    ema_val = round(float(ema_raw), 2) if (ema_raw is not None and not np.isnan(ema_raw)) else None
                    cells[f"ema_{p}"] = build_cell(c_val, c_hist, min_bars=20, ema_val=ema_val)
                cells["ema_10"] = cells["ema_8"]
                tf_data[sym] = (cells, latest_row, sub)
            return tf_data

        daily_map = extract_cells_for_tf(d_parts, lookback=252)
        weekly_map = extract_cells_for_tf(w_parts, lookback=104)
        monthly_map = extract_cells_for_tf(m_parts, lookback=36)

        dt_obj = datetime.strptime(latest_date, "%Y-%m-%d")
        prior_yr = dt_obj.year if dt_obj.month > 1 else dt_obj.year - 1
        prior_mo = dt_obj.month - 1 if dt_obj.month > 1 else 12

        matrix_lookup = {}
        universe_items = []

        all_syms = set(daily_map.keys()) | set(weekly_map.keys())

        for sym in sorted(all_syms):
            clean = sym.replace(".NS", "").strip().upper()
            d_entry = daily_map.get(sym)
            w_entry = weekly_map.get(sym)
            m_entry = monthly_map.get(sym)

            if not d_entry:
                continue

            d_cells, d_latest, d_sub = d_entry
            fallback_cells = {f"ema_{p}": build_cell(None, [], min_bars=20) for p in [8, 20, 50]}
            fallback_cells["ema_10"] = fallback_cells["ema_8"]
            w_cells = w_entry[0] if w_entry else fallback_cells.copy()
            m_cells = m_entry[0] if m_entry else fallback_cells.copy()

            # Timeframe Monotonicity Invariant:
            # If a security does not possess minimum active trading history on the weekly timeframe (< 20 weeks / ~5 months),
            # it cannot possess mature multi-year monthly percentiles. This prevents relisted companies following multi-year
            # bankruptcy/insolvency halts (e.g. DSKULKARNI) from interpolating pre-halt monthly percentiles across an 8-year gap.
            if w_cells.get("ema_20", {}).get("percentile_str") == "IPO":
                for p in [8, 10, 20, 50]:
                    if m_cells.get(f"ema_{p}"):
                        m_cells[f"ema_{p}"]["percentile"] = None
                        m_cells[f"ema_{p}"]["percentile_str"] = "IPO"
                        m_cells[f"ema_{p}"]["color_tier"] = "ipo"
                        val_abs = m_cells[f"ema_{p}"]["stretch_atr"]
                        val_str = f"{int(val_abs)}" if (isinstance(val_abs, (int, float)) and val_abs.is_integer()) else f"{val_abs:.1f}"
                        is_ab = m_cells[f"ema_{p}"]["is_above"]
                        m_cells[f"ema_{p}"]["formatted"] = f"{val_str} ATR{' *' if is_ab else ''}  IPO"

            # Kinetic Vector
            raw_v = d_latest["velocity"][0]
            velocity = round(float(raw_v), 2) if (raw_v is not None and not np.isnan(raw_v)) else 0.0
            d20_cell = d_cells["ema_20"]
            is_exhaustion_hook = bool(
                d20_cell["is_above"] and (d20_cell["percentile"] or 0) >= 90 and velocity < 0
            )

            if is_exhaustion_hook:
                kinetic_status = "exhaustion_hook"
                kinetic_badge = "⚡ Exhaustion Hook"
            elif d20_cell["is_above"] and velocity > 0.2:
                kinetic_status = "thrust"
                kinetic_badge = "🚀 Momentum Thrust"
            elif d20_cell["is_above"] and (d20_cell["percentile"] or 0) >= 90 and velocity >= 0:
                kinetic_status = "saturation"
                kinetic_badge = "⚠️ Peak Saturation"
            else:
                kinetic_status = "normal"
                kinetic_badge = "Normal Drift"

            # Landing Zones
            ema8_val = d_latest["ema_8"][0]
            ema20_val = d_latest["ema_20"][0]
            ema50_val = d_latest["ema_50"][0]
            landing_ema_8 = round(float(ema8_val), 2) if (ema8_val is not None and not np.isnan(ema8_val)) else None
            landing_ema_10 = landing_ema_8
            landing_ema_20 = round(float(ema20_val), 2) if (ema20_val is not None and not np.isnan(ema20_val)) else None
            landing_ema_50 = round(float(ema50_val), 2) if (ema50_val is not None and not np.isnan(ema50_val)) else None

            # CPR Pivot & Top
            cpr_top = None
            cpr_pivot = None
            cpr_tuple = cpr_lookup.get((clean, prior_yr, prior_mo)) or cpr_lookup.get((sym, prior_yr, prior_mo))
            if cpr_tuple:
                mh, ml, mc = cpr_tuple
                if mh is not None and ml is not None and mc is not None:
                    pivot = (mh + ml + mc) / 3.0
                    bc = (mh + ml) / 2.0
                    tc = 2.0 * pivot - bc
                    top_val = max(tc, bc)
                    if not np.isnan(top_val):
                        cpr_top = round(float(top_val), 2)
                    if not np.isnan(pivot):
                        cpr_pivot = round(float(pivot), 2)

            # Decay Mode & Half-Life
            if d20_cell["is_above"]:
                half_life_days = 6.2
                decay_mode = "Time Consolidation"
            else:
                half_life_days = 2.5
                decay_mode = "Price Flush"

            # SBS & HMSR
            sqz_list = [v for v in d_sub["is_squeeze_bar"][-30:].to_list() if v is not None and not np.isnan(v)]
            sqz_count = sum(sqz_list)
            sbs = round(float(sqz_count / max(1.0, d20_cell["stretch_atr"])), 2)
            is_sqz = bool(sqz_list[-1] == 1 if sqz_list else False)

            s20_hist = [v for v in d_sub["s_20"][-252:].to_list() if v is not None and not np.isnan(v)]
            max_s = max(s20_hist, default=1.0)
            hmsr = round(float(d20_cell["stretch_atr"] / max(0.1, max_s)), 2) if (max_s and not np.isnan(max_s)) else None

            pos_hist = [v for v in s20_hist if v >= 0]
            if len(pos_hist) >= 5 and d20_cell["is_above"]:
                mu_pos = np.mean(pos_hist)
                std_pos = np.std(pos_hist)
                if std_pos > 0.001 and not np.isnan(std_pos):
                    z_val = (d20_cell["stretch_atr"] - mu_pos) / std_pos
                    z_tail = round(float(z_val), 2) if not np.isnan(z_val) else None
                else:
                    z_tail = None
            else:
                z_tail = None

            matrix = {
                "daily": d_cells,
                "weekly": w_cells,
                "monthly": m_cells,
                "velocity": velocity,
                "is_exhaustion_hook": is_exhaustion_hook,
                "kinetic_status": kinetic_status,
                "kinetic_badge": kinetic_badge,
                "landing_ema_8": landing_ema_8,
                "landing_ema_10": landing_ema_10,
                "landing_ema_20": landing_ema_20,
                "landing_ema_50": landing_ema_50,
                "landing_cpr_pivot": cpr_pivot,
                "landing_cpr_top": cpr_top,
                "half_life_days": half_life_days,
                "decay_mode": decay_mode,
                "sbs_score": sbs,
                "is_squeeze": is_sqz,
                "hmsr": hmsr,
                "z_score": z_tail,
            }
            matrix_lookup[clean] = matrix

            # Universe candidate selection
            is_trade_today = (d_latest["trade_date"][0] == latest_date)
            series_val = d_latest["series"][0] if "series" in d_latest.columns else "EQ"
            is_valid_series = series_val in ("EQ", "BE", "BZ", "SM")

            if is_trade_today and is_valid_series and not is_etf_or_re(clean):
                c_close = float(d_latest["close"][0] or 0.0)
                if np.isnan(c_close) or c_close <= 0:
                    continue
                p_close = float(d_latest["prev_close"][0] or c_close)
                pct_1d = round(((c_close - p_close) / p_close) * 100.0, 2) if (p_close > 0 and not np.isnan(p_close)) else 0.0
                if np.isnan(pct_1d):
                    pct_1d = 0.0
                vol = int(d_latest["volume"][0] or 0)
                turnover_cr = round((vol * c_close) / 10000000.0, 2)
                if np.isnan(turnover_cr):
                    turnover_cr = 0.0
                th_list = sym_to_themes.get(clean, [])
                sector_val = th_list[0] if th_list else None

                universe_items.append({
                    "symbol": f"{clean}.NS",
                    "clean_symbol": clean,
                    "close": round(c_close, 2),
                    "pct_1d": pct_1d,
                    "volume": vol,
                    "turnover_cr": turnover_cr,
                    "themes": th_list,
                    "sector": sector_val,
                    "ema_stretch": matrix,
                })

        # Enrich 52W items in-place
        for item in high_items + low_items:
            clean_s = item.get("clean_symbol")
            if clean_s in matrix_lookup:
                item["ema_stretch"] = matrix_lookup[clean_s]
            else:
                item["ema_stretch"] = None

        # Sort universe items by turnover descending
        universe_items.sort(key=lambda x: -x["turnover_cr"])

        universe_payload = {
            "metadata": {
                "latest_session": latest_date,
                "total_stocks": len(universe_items),
            },
            "items": universe_items,
        }

        universe_out = output_dir / "market_status" / "ema_stretch_universe.json"
        universe_out.parent.mkdir(parents=True, exist_ok=True)
        with open(universe_out, "w") as f:
            json.dump(universe_payload, f, separators=(',', ':'))

        print(f"  OK   ema_stretch_universe.json ({len(universe_items)} stocks with 9-cell stretch matrices)")
        print(f"  OK   Enriched {len(high_items)} highs and {len(low_items)} lows with EMA stretch telemetry")

    except Exception as e:
        import traceback
        print(f"  ERR  EMA Stretch Matrix universe calculation failed: {e}")
        traceback.print_exc()


def export_52w_high_low_history(output_dir: Path, source_dir: Path):
    """
    Exports rolling 60-day 52-Week High and Low recurrence, streak, and timeline data.
    Ensures 100% parity with Stock_market drilldowns, with an autonomous DuckDB fallback.
    Runs Section 8 Audit Harness before persisting.
    """
    market_status_dir = output_dir / "market_status"
    market_status_dir.mkdir(parents=True, exist_ok=True)
    out_file = market_status_dir / "market_52w_history.json"

    # Ensure scripts directory is in sys.path for vendored utilities
    scripts_dir = Path(__file__).parent
    if str(scripts_dir) not in sys.path:
        sys.path.insert(0, str(scripts_dir))

    try:
        from etf_util import is_etf_or_re
    except ImportError:
        def is_etf_or_re(sym):
            return False

    try:
        from price_bands_util import load_sec_bands, get_security_info
    except ImportError:
        def load_sec_bands():
            return {}
        def get_security_info(sym, bands=None):
            return {"series": "EQ", "band": "20", "remarks": "-"}

    sec_bands = load_sec_bands()

    parquet_paths = []
    env_pq_path = os.environ.get("NSE_PARQUET_PATH", "").strip()
    if env_pq_path:
        parquet_paths.append(Path(env_pq_path))
    env_pq_dir = os.environ.get("NSE_PARQUET_DIR", "").strip()
    if env_pq_dir:
        parquet_paths.append(Path(env_pq_dir))
    parquet_paths.extend([
        source_dir / "nse_master_adjusted_2014_onwards.parquet",
        source_dir / "parquet",
        source_dir.parent / "Stock_market/data/parquet/master_copy.parquet",
        source_dir.parent / "Stock_market/NSE Master parquet/nse_master_adjusted_2014_onwards.parquet",
        Path("data/parquet"),
        Path("/Users/sumeetdas/Desktop/Antigravity Workspaces/Stock_market/data/parquet/master_copy.parquet"),
        Path("/Users/sumeetdas/Antigravity_NSE_Data/nse_master_adjusted_2014_onwards.parquet"),
        Path("/home/ubuntu/NSE_data/nse_master_adjusted_2014_onwards.parquet"),
    ])

    drilldown_data = {}

    # 1. Check candidate paths for Stock_market drilldowns
    candidate_dirs = []
    env_sm = os.environ.get("STOCK_MARKET_DRILLDOWNS", "").strip()
    if env_sm:
        candidate_dirs.append(Path(env_sm))
    candidate_dirs.extend([
        Path("/Users/sumeetdas/Desktop/Antigravity Workspaces/Stock_market/data/drilldowns"),
        Path("../Stock_market/data/drilldowns"),
        Path("../../Stock_market/data/drilldowns"),
        source_dir / "drilldowns",
        source_dir.parent / "Stock_market/data/drilldowns",
    ])

    drilldown_dir = None
    for p in candidate_dirs:
        if p and p.is_dir():
            year_files = [f for f in p.glob("*.json") if f.stem.isdigit()]
            if year_files:
                drilldown_dir = p
                break

    if drilldown_dir:
        print(f"  Found drilldowns directory: {drilldown_dir}")
        # Identify year files
        year_files = sorted([f for f in drilldown_dir.glob("*.json") if f.stem.isdigit()], key=lambda f: int(f.stem), reverse=True)
        if year_files:
            latest_year_file = year_files[0]
            with open(latest_year_file, "r") as f:
                drilldown_data.update(json.load(f))

            # If sessions < 60 and there is a previous year, load previous year too
            if len(drilldown_data) < 60 and len(year_files) > 1:
                prev_year_file = year_files[1]
                with open(prev_year_file, "r") as f:
                    prev_data = json.load(f)
                    for dt_k, dt_v in prev_data.items():
                        if dt_k not in drilldown_data:
                            drilldown_data[dt_k] = dt_v

    # 2. Check candidate parquets and determine max available date
    parquet_paths = []
    env_pq_path = os.environ.get("NSE_PARQUET_PATH", "").strip()
    if env_pq_path:
        parquet_paths.append(Path(env_pq_path))
    env_pq_dir = os.environ.get("NSE_PARQUET_DIR", "").strip()
    if env_pq_dir:
        parquet_paths.append(Path(env_pq_dir))
    parquet_paths.extend([
        Path("/Users/sumeetdas/Antigravity_NSE_Data/nse_master_adjusted_2014_onwards.parquet"),
        source_dir / "nse_master_adjusted_2014_onwards.parquet",
        source_dir / "parquet",
        source_dir.parent / "Stock_market/data/parquet/master_copy.parquet",
        source_dir.parent / "Stock_market/NSE Master parquet/nse_master_adjusted_2014_onwards.parquet",
        Path("data/parquet"),
        Path("/Users/sumeetdas/Desktop/Antigravity Workspaces/Stock_market/data/parquet/master_copy.parquet"),
        Path("/home/ubuntu/NSE_data/nse_master_adjusted_2014_onwards.parquet"),
    ])
    valid_parquets = [p for p in parquet_paths if p and (p.is_file() or (p.is_dir() and list(p.glob("**/*.parquet"))))]
    chosen_parquet = None
    max_pq_date = None
    for p in valid_parquets:
        try:
            import duckdb
            con_chk = duckdb.connect()
            con_chk.execute("PRAGMA max_memory = '256MB'")
            con_chk.execute("PRAGMA threads = 2")
            pq_pattern_chk = f"{p}/**/*.parquet" if p.is_dir() else str(p)
            r_chk = con_chk.execute(f"SELECT STRFTIME(CAST(MAX(trade_date) AS DATE), '%Y-%m-%d') FROM read_parquet('{pq_pattern_chk}', union_by_name=true)").fetchone()
            con_chk.close()
            if r_chk and r_chk[0]:
                if max_pq_date is None or r_chk[0] > max_pq_date:
                    max_pq_date = r_chk[0]
                    chosen_parquet = p
        except Exception as e:
            print(f"  Notice: Could not check master parquet max date for {p}: {e}")

    drilldown_max_date = max(drilldown_data.keys(), default="")
    needs_duckdb = (not drilldown_data) or (max_pq_date is not None and drilldown_max_date < max_pq_date)

    if needs_duckdb and chosen_parquet:
        if drilldown_max_date and max_pq_date and drilldown_max_date < max_pq_date:
            print(f"  Notice: Drilldowns date ({drilldown_max_date}) < master parquet ({max_pq_date}). Supplementing sessions using DuckDB from {chosen_parquet}...")
        else:
            print(f"  Drilldowns not found; calculating 52W history using DuckDB from {chosen_parquet}...")
        existing_drilldown_dates = set(drilldown_data.keys())
        try:
            import duckdb
            con = duckdb.connect()
            con.execute("PRAGMA max_memory = '256MB'")
            con.execute("PRAGMA threads = 2")
            try:
                from corporate_actions_util import register_corporate_actions_duckdb
                register_corporate_actions_duckdb(con)
                has_ca = True
            except Exception as e:
                print(f"  Notice: Corporate actions DuckDB table: {e}")
                has_ca = False

            parquet_pattern = f"{chosen_parquet}/**/*.parquet" if chosen_parquet.is_dir() else str(chosen_parquet)

            # Check if master parquet is pre-adjusted (has non-null adj_close) to prevent double adjustment
            has_adj = False
            try:
                cols_check = [c[0] for c in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{parquet_pattern}', union_by_name=true) LIMIT 1").fetchall()]
                if "adj_close" in cols_check:
                    adj_cnt = con.execute(f"SELECT COUNT(adj_close) FROM read_parquet('{parquet_pattern}', union_by_name=true) WHERE adj_close IS NOT NULL LIMIT 1").fetchone()
                    if adj_cnt and adj_cnt[0] > 0:
                        has_adj = True
            except Exception as e:
                print(f"  Notice: Could not check for adj_close column in master parquet: {e}")

            ca_join = """
            LEFT JOIN corporate_action_intervals cai
              ON b.symbol = cai.symbol
             AND b.d >= cai.start_date
             AND b.d <= cai.end_date
            """ if (has_ca and not has_adj) else ""
            adj_factor_expr = "1.0" if has_adj else ("COALESCE(cai.adj_factor, 1.0)" if has_ca else "1.0")
            warmup_filter = f"AND trade_date >= (CAST('{max_pq_date}' AS DATE) - INTERVAL 560 DAY)" if max_pq_date else ""

            query = f"""
            WITH base AS (
                SELECT 
                    TRIM(symbol) as symbol,
                    CAST(trade_date AS DATE) as d,
                    COALESCE(adj_close, close) as base_close,
                    COALESCE(adj_high, high) as base_high,
                    COALESCE(adj_low, low) as base_low,
                    close as raw_close,
                    volume
                FROM read_parquet('{parquet_pattern}', union_by_name=true)
                WHERE series IN ('EQ', 'BE', 'BZ', 'SM')
                  {warmup_filter}
            ),
            adjusted AS (
                SELECT 
                    b.symbol,
                    b.d,
                    b.base_close * {adj_factor_expr} as adj_close,
                    b.base_high * {adj_factor_expr} as adj_high,
                    b.base_low * {adj_factor_expr} as adj_low,
                    b.raw_close,
                    b.volume,
                    ROW_NUMBER() OVER (PARTITION BY b.symbol ORDER BY b.d) as session_num,
                    LAG(b.base_close * {adj_factor_expr}, 1) OVER (PARTITION BY b.symbol ORDER BY b.d) as prev_close,
                    LAG(b.base_close * {adj_factor_expr}, 5) OVER (PARTITION BY b.symbol ORDER BY b.d) as prev_5d_close,
                    MAX(b.base_high * {adj_factor_expr}) OVER (
                        PARTITION BY b.symbol 
                        ORDER BY b.d 
                        ROWS BETWEEN 252 PRECEDING AND 1 PRECEDING
                    ) as high_52w,
                    MIN(b.base_low * {adj_factor_expr}) OVER (
                        PARTITION BY b.symbol 
                        ORDER BY b.d 
                        ROWS BETWEEN 252 PRECEDING AND 1 PRECEDING
                    ) as low_52w
                FROM base b
                {ca_join}
            )
            SELECT 
                symbol,
                d::VARCHAR as date_str,
                raw_close,
                ROUND(((adj_close - prev_close) / prev_close) * 100.0, 2) as pct_1d,
                ROUND(((adj_close - prev_5d_close) / prev_5d_close) * 100.0, 2) as pct_5d,
                volume,
                ROUND(raw_close * volume / 10000000.0, 2) as turnover_cr,
                CASE WHEN session_num >= 252 AND adj_high >= high_52w THEN 1 ELSE 0 END as is_high,
                CASE WHEN session_num >= 252 AND adj_low <= low_52w AND NOT (adj_high >= high_52w) THEN 1 ELSE 0 END as is_low
            FROM adjusted
            WHERE d >= (SELECT MAX(d) - INTERVAL 120 DAY FROM base)
            ORDER BY d ASC
            """
            rows = con.execute(query).fetchall()
            con.close()

            for sym, d_str, c, p1, p5, v, t, is_h, is_l in rows:
                if is_etf_or_re(sym):
                    continue
                if d_str in existing_drilldown_dates:
                    continue
                if d_str not in drilldown_data:
                    drilldown_data[d_str] = {"high52w": [], "low52w": []}
                if is_h:
                    drilldown_data[d_str]["high52w"].append([sym, c, p1 or 0.0, p5 or 0.0, v or 0, t or 0.0])
                if is_l:
                    drilldown_data[d_str]["low52w"].append([sym, c, p1 or 0.0, p5 or 0.0, v or 0, t or 0.0])
        except Exception as e:
            print(f"  DuckDB fallback error: {e}")

    if not drilldown_data:
        print("  WARN: No 52-Week High/Low history data could be calculated.")
        if out_file.exists():
            print(f"  Retaining existing {out_file}")
            return
        payload = {
            "metadata": {"latest_session": "", "window_sessions": 0, "start_date": "", "end_date": ""},
            "dates": [],
            "highs": [],
            "lows": [],
            "daily_lists": {}
        }
        with open(out_file, "w") as f:
            json.dump(payload, f, indent=2)
        return

    # Sanitize drilldown entries (harmonize symbols, deduplicate, filter ETFs, REs, unseasoned stocks, and enforce mutual exclusion)
    try:
        from symbol_change_util import get_terminal_symbol_map
        terminal_map = get_terminal_symbol_map()
    except Exception:
        terminal_map = {}

    for dt in list(drilldown_data.keys()):
        session = drilldown_data[dt]
        raw_highs = session.get("high52w", [])
        raw_lows = session.get("low52w", [])

        clean_highs = []
        seen_highs = set()
        for row in raw_highs:
            if not row or not row[0]:
                continue
            raw_sym = str(row[0]).strip().upper().replace(".NS", "")
            sym = terminal_map.get(raw_sym, raw_sym)
            if not sym or sym in seen_highs or is_etf_or_re(sym) or sym.endswith("-RE"):
                continue
            seen_highs.add(sym)
            row_copy = list(row)
            row_copy[0] = sym
            clean_highs.append(row_copy)

        clean_lows = []
        seen_lows = set()
        for row in raw_lows:
            if not row or not row[0]:
                continue
            raw_sym = str(row[0]).strip().upper().replace(".NS", "")
            sym = terminal_map.get(raw_sym, raw_sym)
            if not sym or sym in seen_lows or sym in seen_highs or is_etf_or_re(sym) or sym.endswith("-RE"):
                continue
            seen_lows.add(sym)
            row_copy = list(row)
            row_copy[0] = sym
            clean_lows.append(row_copy)

        drilldown_data[dt]["high52w"] = clean_highs
        drilldown_data[dt]["low52w"] = clean_lows

    # 3. Process sessions and calculate streaks & recurrence
    all_dates = sorted(drilldown_data.keys())
    selected_dates = all_dates[-60:] if len(all_dates) >= 60 else all_dates
    latest_date = selected_dates[-1]
    dates_20 = selected_dates[-20:]
    dates_10 = selected_dates[-10:]
    dates_5 = selected_dates[-5:]

    daily_lists = {}
    for dt in selected_dates:
        session_highs = [f"{row[0].strip().upper().replace('.NS', '')}.NS" for row in drilldown_data[dt].get("high52w", [])]
        session_lows = [f"{row[0].strip().upper().replace('.NS', '')}.NS" for row in drilldown_data[dt].get("low52w", [])]
        daily_lists[dt] = {
            "highs": session_highs,
            "lows": session_lows
        }

    # Load High/Low mapping from parquet if available for circuit lock detection
    hl_lookup = {}
    chosen_pq = chosen_parquet

    if chosen_pq and selected_dates:
        try:
            import duckdb
            con = duckdb.connect()
            con.execute("PRAGMA max_memory = '256MB'")
            con.execute("PRAGMA threads = 2")
            pq_pattern = f"{chosen_pq}/**/*.parquet" if chosen_pq.is_dir() else str(chosen_pq)
            min_date = selected_dates[0]
            q = f"""
            SELECT TRIM(symbol), STRFTIME(CAST(trade_date AS DATE), '%Y-%m-%d'), high, low, series
            FROM read_parquet('{pq_pattern}', union_by_name=true)
            WHERE trade_date >= '{min_date}'
            """
            rows = con.execute(q).fetchall()
            con.close()
            for s, dt_str, h, l, ser in rows:
                clean_s = terminal_map.get(s, s)
                hl_lookup[(clean_s, dt_str)] = (float(h) if h is not None else None, float(l) if l is not None else None, ser)
        except Exception as e:
            print(f"  Notice: High/Low parquet lookup: {e}")

    def process_side(list_key, sort_desc=True):
        sym_to_tuples = {}
        for dt in selected_dates:
            sym_to_tuples[dt] = {}
            for row in drilldown_data[dt].get(list_key, []):
                clean = row[0].strip().upper().replace(".NS", "")
                sym_to_tuples[dt][clean] = row

        all_symbols = set()
        for dt in selected_dates:
            all_symbols.update(sym_to_tuples[dt].keys())

        items = []
        for clean in all_symbols:
            hit_dates = [dt for dt in selected_dates if clean in sym_to_tuples[dt]]
            last_hit = max(hit_dates)
            last_row = sym_to_tuples[last_hit][clean]

            close = round(float(last_row[1]), 2) if len(last_row) > 1 and last_row[1] is not None else 0.0
            pct_1d = round(float(last_row[2]), 2) if len(last_row) > 2 and last_row[2] is not None else 0.0
            pct_5d = round(float(last_row[3]), 2) if len(last_row) > 3 and last_row[3] is not None else 0.0
            vol = float(last_row[4]) if len(last_row) > 4 and last_row[4] is not None else 0.0
            t_cr = round(float(last_row[5]), 2) if len(last_row) > 5 and last_row[5] is not None else round(close * vol / 10000000.0, 2)

            c5 = sum(1 for dt in dates_5 if clean in sym_to_tuples[dt])
            c10 = sum(1 for dt in dates_10 if clean in sym_to_tuples[dt])
            c20 = sum(1 for dt in dates_20 if clean in sym_to_tuples[dt])
            c60 = len(hit_dates)

            streak = 0
            if last_hit == latest_date:
                for dt in reversed(selected_dates):
                    if clean in sym_to_tuples[dt]:
                        streak += 1
                    else:
                        break

            is_fresh = (last_hit == latest_date and c20 == 1)
            raw_h20 = [1 if clean in sym_to_tuples[dt] else 0 for dt in dates_20]
            # Ensure history_20d always has exactly 20 elements (padded with leading zeros if fewer than 20 sessions available)
            h20 = ([0] * max(0, 20 - len(raw_h20))) + raw_h20

            raw_h60 = [1 if clean in sym_to_tuples[dt] else 0 for dt in selected_dates]
            # Ensure history_60d has exactly len(selected_dates) elements (up to 60)
            target_len = len(selected_dates)
            h60 = ([0] * max(0, target_len - len(raw_h60))) + raw_h60

            band_info = get_security_info(clean, sec_bands)
            series = band_info.get("series", "EQ") or "EQ"
            circuit_band = band_info.get("band", "20") or "20"

            # Check circuit lock & prefer live parquet series over cached sec_bands.json
            hl_info = hl_lookup.get((clean, last_hit))
            if hl_info and len(hl_info) > 2 and hl_info[2]:
                live_ser = str(hl_info[2]).strip().upper()
                if live_ser:
                    series = live_ser
            if hl_info and hl_info[0] is not None and hl_info[1] is not None:
                raw_high, raw_low = hl_info[0], hl_info[1]
                is_circuit_locked = bool(raw_high == raw_low and abs(pct_1d) >= 1.9)
            else:
                is_circuit_locked = bool(circuit_band in ("2", "5") and abs(pct_1d) >= (float(circuit_band) - 0.1))

            recency_days = (len(selected_dates) - 1) - selected_dates.index(last_hit) if last_hit in selected_dates else 0

            items.append({
                "symbol": f"{clean}.NS",
                "clean_symbol": clean,
                "series": series,
                "circuit_band": circuit_band,
                "is_circuit_locked": is_circuit_locked,
                "close": close,
                "pct_1d": pct_1d,
                "pct_5d": pct_5d,
                "volume": vol,
                "turnover_cr": t_cr,
                "count_5d": c5,
                "count_10d": c10,
                "count_20d": c20,
                "count_60d": c60,
                "streak": streak,
                "is_fresh_20d": is_fresh,
                "last_hit_date": last_hit,
                "recency_days": recency_days,
                "history_20d": h20,
                "history_60d": h60,
            })

        if sort_desc:
            items.sort(key=lambda x: (-x["count_20d"], -x["streak"], -x["count_60d"], -x["pct_1d"]))
        else:
            items.sort(key=lambda x: (-x["count_20d"], -x["streak"], -x["count_60d"], x["pct_1d"]))
        return items

    high_items = process_side("high52w", sort_desc=True)
    low_items = process_side("low52w", sort_desc=False)

    # 4. Enrich high_items and low_items with microstructure & confluence indicators
    print("  Enriching 52W recurrence items with market microstructure, Monthly CPR, 20 EMA & Sector Waves...")

    # 4.1 10D Sector Wave calculation using industry_themes.py
    root_dir = Path(__file__).resolve().parent.parent
    if str(root_dir) not in sys.path:
        sys.path.insert(0, str(root_dir))
    try:
        from industry_themes import INDUSTRY_THEMES
    except ImportError:
        INDUSTRY_THEMES = {}

    active_high_10d = {item["clean_symbol"] for item in high_items if item.get("count_10d", 0) >= 1}
    active_low_10d = {item["clean_symbol"] for item in low_items if item.get("count_10d", 0) >= 1}

    theme_waves_high = {}
    sector_waves_meta = {}
    for theme_name, constituents in INDUSTRY_THEMES.items():
        theme_clean_syms = [s.replace(".NS", "").strip().upper() for s in constituents]
        active_in_theme = [s for s in theme_clean_syms if s in active_high_10d]
        theme_waves_high[theme_name] = len(active_in_theme)
        if active_in_theme:
            sector_waves_meta[theme_name] = [f"{s}.NS" for s in sorted(active_in_theme)]

    theme_waves_low = {}
    sector_waves_low_meta = {}
    for theme_name, constituents in INDUSTRY_THEMES.items():
        theme_clean_syms = [s.replace(".NS", "").strip().upper() for s in constituents]
        active_in_theme_low = [s for s in theme_clean_syms if s in active_low_10d]
        theme_waves_low[theme_name] = len(active_in_theme_low)
        if active_in_theme_low:
            sector_waves_low_meta[theme_name] = [f"{s}.NS" for s in sorted(active_in_theme_low)]

    sym_to_themes = {}
    for theme_name, constituents in INDUSTRY_THEMES.items():
        for s in constituents:
            c = s.replace(".NS", "").strip().upper()
            sym_to_themes.setdefault(c, []).append(theme_name)

    # 4.2 Parquet microstructure calculation (Monthly CPR, 20 EMA, Volume & Delivery, Candle Anatomy)
    chosen_pq = chosen_parquet if 'chosen_parquet' in locals() and chosen_parquet else None
    if not chosen_pq:
        for p in parquet_paths:
            if p and (p.is_file() or (p.is_dir() and list(p.glob("**/*.parquet")))):
                chosen_pq = p
                break

    micro_lookup = {}
    cpr_lookup = {}
    multi_year_lookup = {}
    symbol_bars_map = {}

    if chosen_pq and selected_dates:
        try:
            import duckdb
            import polars as pl

            con = duckdb.connect()
            con.execute("PRAGMA max_memory = '256MB'")
            con.execute("PRAGMA threads = 2")
            pq_pattern = f"{chosen_pq}/**/*.parquet" if chosen_pq.is_dir() else str(chosen_pq)
            min_date = selected_dates[0]

            pq_cols = set(c[0] for c in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{pq_pattern}', union_by_name=true)").fetchall())
            has_adj = "adj_close" in pq_cols

            # Register symbol change mapping table for SQL unification
            has_sym_map = False
            if terminal_map:
                try:
                    con.execute("CREATE OR REPLACE TEMP TABLE symbol_changes_map (old_symbol VARCHAR, new_symbol VARCHAR)")
                    con.executemany("INSERT INTO symbol_changes_map VALUES (?, ?)", list(terminal_map.items()))
                    has_sym_map = True
                except Exception as e:
                    print(f"  Notice: Could not register symbol_changes_map in DuckDB: {e}")

            sym_expr = "COALESCE(m.new_symbol, TRIM(b.symbol))" if has_sym_map else "TRIM(b.symbol)"
            sym_join = "LEFT JOIN symbol_changes_map m ON TRIM(b.symbol) = m.old_symbol" if has_sym_map else ""

            ca_join = ""
            ca_factor_expr = "1.0"
            try:
                from corporate_actions_util import register_corporate_actions_duckdb
                register_corporate_actions_duckdb(con)
                ca_join = """
                LEFT JOIN corporate_action_intervals cai
                  ON TRIM(b.symbol) = cai.symbol
                 AND CAST(b.trade_date AS DATE) >= cai.start_date
                 AND CAST(b.trade_date AS DATE) <= cai.end_date
                """
                ca_factor_expr = "COALESCE(cai.adj_factor, 1.0)"
            except Exception as e:
                print(f"  Notice: Corporate actions DuckDB table: {e}")

            # Monthly CPR query (anchored to prior calendar month)
            cpr_h = f"MAX(COALESCE(b.adj_high, b.high * {ca_factor_expr}))" if has_adj else f"MAX(b.high * {ca_factor_expr})"
            cpr_l = f"MIN(COALESCE(b.adj_low, b.low * {ca_factor_expr}))" if has_adj else f"MIN(b.low * {ca_factor_expr})"
            cpr_c = f"ARG_MAX(COALESCE(b.adj_close, b.close * {ca_factor_expr}), CAST(b.trade_date AS DATE))" if has_adj else f"ARG_MAX(b.close * {ca_factor_expr}, CAST(b.trade_date AS DATE))"
            cpr_ca_join = ca_join

            q_cpr = f"""
            SELECT 
                {sym_expr} as symbol,
                DATE_TRUNC('month', CAST(b.trade_date AS DATE)) as month_start,
                {cpr_h} as m_high,
                {cpr_l} as m_low,
                {cpr_c} as m_close
            FROM read_parquet('{pq_pattern}', union_by_name=true) b
            {sym_join}
            {cpr_ca_join}
            WHERE b.series IN ('EQ', 'BE', 'BZ', 'SM')
              AND b.trade_date >= (CAST('{min_date}' AS DATE) - INTERVAL 120 DAY)
            GROUP BY {sym_expr}, DATE_TRUNC('month', CAST(b.trade_date AS DATE))
            """
            cpr_rows = con.execute(q_cpr).fetchall()
            for sym, m_start, mh, ml, mc in cpr_rows:
                if m_start and mh is not None and ml is not None and mc is not None:
                    cpr_lookup[(sym, m_start.year, m_start.month)] = (float(mh), float(ml), float(mc))

            # Daily warmup query (90-day warmup before selected_dates[0])
            d_open = f"COALESCE(b.adj_open, b.open * {ca_factor_expr}) as open" if has_adj else f"b.open * {ca_factor_expr} as open"
            d_high = f"COALESCE(b.adj_high, b.high * {ca_factor_expr}) as high" if has_adj else f"b.high * {ca_factor_expr} as high"
            d_low = f"COALESCE(b.adj_low, b.low * {ca_factor_expr}) as low" if has_adj else f"b.low * {ca_factor_expr} as low"
            d_close = f"COALESCE(b.adj_close, b.close * {ca_factor_expr}) as close" if has_adj else f"b.close * {ca_factor_expr} as close"
            daily_ca_join = ca_join

            q_daily = f"""
            SELECT 
                {sym_expr} as symbol,
                STRFTIME(CAST(b.trade_date AS DATE), '%Y-%m-%d') as trade_date,
                {d_open},
                {d_high},
                {d_low},
                {d_close},
                b.volume,
                b.deliv_qty,
                b.deliv_pct,
                b.series
            FROM read_parquet('{pq_pattern}', union_by_name=true) b
            {sym_join}
            {daily_ca_join}
            WHERE b.series IN ('EQ', 'BE', 'BZ', 'SM')
              AND b.trade_date >= (CAST('{min_date}' AS DATE) - INTERVAL 250 DAY)
            ORDER BY symbol, trade_date ASC
            """
            daily_df = con.execute(q_daily).pl()

            # Multi-Year ceiling query (ATH, 5Y, 3Y, 2Y) with session-count guards and split/bonus adjustment
            my_h = f"MAX(COALESCE(b.adj_high, b.high * {ca_factor_expr}))" if has_adj else f"MAX(b.high * {ca_factor_expr})"
            q_my = f"""
            WITH daily_bars AS (
                SELECT 
                    {sym_expr} as symbol,
                    CAST(b.trade_date AS DATE) as d,
                    {my_h} as h_val
                FROM read_parquet('{pq_pattern}', union_by_name=true) b
                {sym_join}
                {ca_join}
                WHERE b.series IN ('EQ', 'BE', 'BZ', 'SM')
                GROUP BY {sym_expr}, CAST(b.trade_date AS DATE)
            ),
            ranked AS (
                SELECT 
                    symbol,
                    d,
                    h_val,
                    ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY d DESC) as rn
                FROM daily_bars
            )
            SELECT 
                symbol,
                COUNT(*) as session_count,
                MAX(CASE WHEN rn = 1 THEN h_val END) as adj_high,
                MAX(CASE WHEN rn BETWEEN 2 AND 1001 THEN h_val END) as max_5y,
                MAX(CASE WHEN rn BETWEEN 2 AND 601 THEN h_val END) as max_3y,
                MAX(CASE WHEN rn BETWEEN 2 AND 401 THEN h_val END) as max_2y,
                MAX(CASE WHEN rn >= 2 THEN h_val END) as max_ath
            FROM ranked
            GROUP BY symbol
            """
            my_rows = con.execute(q_my).fetchall()
            for sym, cnt, th, m5, m3, m2, ath in my_rows:
                multi_year_lookup[sym] = (cnt, th, m5, m3, m2, ath)

            con.close()

            if len(daily_df) > 0:
                daily_df = (
                    daily_df.with_columns(
                        pl.col("series")
                        .cast(pl.String)
                        .str.strip_chars()
                        .str.to_uppercase()
                        .replace_strict(_SERIES_PRIORITY_MAP, default=99)
                        .alias("_sprio")
                    )
                    .sort(["symbol", "trade_date", "_sprio"])
                    .unique(subset=["symbol", "trade_date"], keep="first", maintain_order=True)
                    .drop("_sprio")
                )
                daily_df = daily_df.sort(["symbol", "trade_date"])
                daily_df = daily_df.with_columns(
                    pl.col("close").ewm_mean(span=8, adjust=False).over("symbol").alias("ema_8"),
                    pl.col("close").ewm_mean(span=8, adjust=False).over("symbol").alias("ema_10"),
                    pl.col("close").ewm_mean(span=20, adjust=False).over("symbol").alias("ema_20"),
                    pl.col("volume").rolling_mean(window_size=20, min_samples=1).over("symbol").alias("vol_sma20"),
                    pl.col("deliv_qty").rolling_mean(window_size=20, min_samples=1).over("symbol").alias("deliv_qty_sma20"),
                    pl.col("open").shift(1).over("symbol").alias("prev_open"),
                    pl.col("close").shift(1).over("symbol").alias("prev_close"),
                    pl.col("close").shift(5).over("symbol").alias("prev_5d_close"),
                    pl.when((pl.col("close") < pl.col("open")) | (pl.col("close") < pl.col("close").shift(1).over("symbol")))
                      .then(pl.col("volume"))
                      .otherwise(0)
                      .alias("down_volume"),
                )

                daily_df = daily_df.with_columns(
                    pl.col("down_volume").shift(1).rolling_max(window_size=10, min_samples=1).over("symbol").alias("max_down_vol_10d")
                )

                # Pocket pivot (Morales & Kacher): today close >= open or close >= prev_close,
                # volume > max down volume of prior 10 sessions (or 1.25x SMA20 if zero down days),
                # and price hugging support (within 5% above or 2% below EMA 8 or EMA 20)
                daily_df = daily_df.with_columns(
                    (
                        ((pl.col("close") >= pl.col("open")) | (pl.col("close") >= pl.col("prev_close"))) &
                        (
                            pl.when(pl.col("max_down_vol_10d") > 0)
                            .then(pl.col("volume") > pl.col("max_down_vol_10d"))
                            .otherwise(pl.col("volume") > (pl.col("vol_sma20") * 1.25))
                        ) &
                        (
                            ((pl.col("close") >= pl.col("ema_8") * 0.98) & ((pl.col("close") - pl.col("ema_8")) / pl.col("ema_8") <= 0.05)) |
                            ((pl.col("close") >= pl.col("ema_20") * 0.98) & ((pl.col("close") - pl.col("ema_20")) / pl.col("ema_20") <= 0.05))
                        )
                    ).alias("is_pocket_pivot")
                )

                all_target_syms = set(item["clean_symbol"] for item in high_items + low_items)
                filtered_df = daily_df.filter(pl.col("symbol").is_in(list(all_target_syms)))
                micro_lookup = {(r["symbol"], r["trade_date"]): r for r in filtered_df.to_dicts()}

                for r in filtered_df.iter_rows(named=True):
                    sym = r["symbol"]
                    if sym not in symbol_bars_map:
                        symbol_bars_map[sym] = []
                    symbol_bars_map[sym].append(r)

        except Exception as e:
            print(f"  Notice: Microstructure parquet extraction failed: {e}")

    def compute_base_time_symmetry(bars, eval_date_str=None, streak=0):
        if not bars or len(bars) < 15:
            return {
                "t_left": None,
                "t_right": None,
                "ratio": None,
                "depth": None,
                "status": "neutral",
                "breakout_date": None,
                "pct_above_pivot": None,
            }

        date_to_idx = {str(b["trade_date"])[:10]: i for i, b in enumerate(bars)}
        eval_idx = date_to_idx.get(str(eval_date_str)[:10], len(bars) - 1) if eval_date_str else len(bars) - 1

        active_bars = bars[:eval_idx + 1]
        N = len(active_bars)
        if N < 15:
            return {
                "t_left": None,
                "t_right": None,
                "ratio": None,
                "depth": None,
                "status": "neutral",
                "breakout_date": None,
                "pct_above_pivot": None,
            }

        current_close = active_bars[-1].get("close") or 0

        # =========================================================================
        # TIER 1: ACTIVE COMPLETED BREAKOUT (Within last 20 trading sessions)
        # Search backwards from N - 4 down to max(0, N - 90) for Peak A whose
        # breakout occurred recently (0 <= N - 1 - bo_idx <= 20)
        # =========================================================================
        active_breakouts = []
        for cand_idx in range(N - 4, max(0, N - 90), -1):
            cand_high = active_bars[cand_idx].get("high")
            if cand_high is None or cand_high <= 0:
                continue

            # Swing peak check: high >= neighboring bars
            if cand_idx >= 2:
                prev1 = active_bars[cand_idx - 1].get("high") or 0
                prev2 = active_bars[cand_idx - 2].get("high") or 0
                if cand_high < prev1 or cand_high < prev2:
                    continue

            # Find first decisive breakout bar crossing Peak A
            bo_idx = None
            for j in range(cand_idx + 1, N):
                h_j = active_bars[j].get("high") or 0
                c_j = active_bars[j].get("close") or 0
                if c_j >= cand_high * 0.995 or h_j >= cand_high * 1.008:
                    bo_idx = j
                    break

            # Anti-Staleness Gate: breakout must have occurred within the last 20 sessions (~1 month)
            if bo_idx is None or (N - 1 - bo_idx) > 20:
                continue

            base_duration = bo_idx - cand_idx
            if base_duration < 8:
                continue

            lows_slice = [
                active_bars[k].get("low")
                for k in range(cand_idx + 1, bo_idx)
                if active_bars[k].get("low") is not None
            ]
            if not lows_slice:
                continue

            min_l = min(lows_slice)
            cand_troughs = [
                cand_idx + 1 + idx
                for idx, l in enumerate(lows_slice)
                if l <= min_l * 1.01
            ]
            trough_idx = cand_troughs[-1]
            trough_low = active_bars[trough_idx].get("low")

            t_left = trough_idx - cand_idx
            t_right = bo_idx - trough_idx
            depth = round(((cand_high - trough_low) / cand_high) * 100.0, 1)

            if depth < 4.0 or t_left < 2 or t_right < 2:
                continue

            # Active breakout holding condition:
            # 1. Price must be holding near or above breakout level (not broken down > 3% below pivot)
            if current_close < cand_high * 0.97:
                continue

            # 2. If a higher swing peak formed after breakout and then corrected > 8%, that higher peak supersedes this base!
            subsequent_highs = [active_bars[k].get("high") or 0 for k in range(bo_idx, N)]
            max_sub_h = max(subsequent_highs) if subsequent_highs else cand_high
            if max_sub_h > cand_high * 1.02:
                max_sub_idx = bo_idx + subsequent_highs.index(max_sub_h)
                if max_sub_idx < N - 1:
                    min_after_peak = min([active_bars[k].get("low") or 999999 for k in range(max_sub_idx, N)])
                    if (max_sub_h - min_after_peak) / max_sub_h >= 0.08:
                        continue # Superseded by new peak-trough cycle!

            ratio = round(t_right / max(1, t_left), 2)
            pct_ext = round(((current_close - cand_high) / cand_high) * 100.0, 1)

            # Early Runaway Promotion Gate:
            # In CANSLIM / Minervini swing trading methodology, the actionable breakout buy zone
            # is 0% to +5% (with max chase ceiling at +7% to +8%).
            # Once a stock is >= +8.0% above its breakout pivot (or >= +6.0% with active streak >= 3d),
            # it has escaped the buy zone and entered an extended Stage-2 Runaway Momentum advance.
            # It is classified as 'runaway_trend' so traders do not mistakenly chase it as an actionable
            # base breakout, while fully retaining its base origin telemetry (ratio, depth, t_left, t_right, breakout_date).
            if pct_ext >= 8.0 or (streak >= 3 and pct_ext >= 6.0):
                status = "runaway_trend"
            elif ratio < 0.40:
                status = "v_shape_trap"
            elif 0.65 <= ratio <= 1.35:
                status = "symmetrical"
            elif ratio > 1.80:
                status = "protracted"
            else:
                status = "neutral"

            active_breakouts.append(
                {
                    "status": status,
                    "ratio": ratio,
                    "depth": depth,
                    "t_left": t_left,
                    "t_right": t_right,
                    "breakout_date": str(active_bars[bo_idx].get("trade_date"))[:10],
                    "pct_above_pivot": pct_ext,
                    "bo_idx": bo_idx,
                }
            )

        if active_breakouts:
            return max(active_breakouts, key=lambda b: b["bo_idx"])

        # =========================================================================
        # TIER 2: ACTIVE FORMING BASE (Consolidating below resistance, no breakout)
        # Search backwards for a governing peak that has held for >= 8 sessions
        # =========================================================================
        for cand_idx in range(N - 4, max(0, N - 60), -1):
            cand_high = active_bars[cand_idx].get("high")
            if cand_high is None or cand_high <= 0:
                continue

            if cand_idx >= 2:
                prev1 = active_bars[cand_idx - 1].get("high") or 0
                prev2 = active_bars[cand_idx - 2].get("high") or 0
                if cand_high < prev1 or cand_high < prev2:
                    continue

            broken_out = False
            for j in range(cand_idx + 1, N):
                h_j = active_bars[j].get("high") or 0
                c_j = active_bars[j].get("close") or 0
                if c_j >= cand_high * 1.01 or h_j >= cand_high * 1.02:
                    broken_out = True
                    break
            if broken_out:
                continue

            base_duration = N - 1 - cand_idx
            if base_duration < 8:
                continue

            lows_slice = [
                active_bars[k].get("low")
                for k in range(cand_idx + 1, N)
                if active_bars[k].get("low") is not None
            ]
            if not lows_slice:
                continue

            min_l = min(lows_slice)
            cand_troughs = [
                cand_idx + 1 + idx
                for idx, l in enumerate(lows_slice)
                if l <= min_l * 1.01
            ]
            trough_idx = cand_troughs[-1]
            trough_low = active_bars[trough_idx].get("low")

            t_left = trough_idx - cand_idx
            t_right = N - 1 - trough_idx
            depth = round(((cand_high - trough_low) / cand_high) * 100.0, 1)

            if depth < 4.0 or t_left < 2 or t_right < 1:
                continue

            pct_ext = round(((current_close - cand_high) / cand_high) * 100.0, 1)
            ratio = round(t_right / max(1, t_left), 2)

            return {
                "status": "forming",
                "ratio": ratio,
                "depth": depth,
                "t_left": t_left,
                "t_right": t_right,
                "breakout_date": None,
                "pct_above_pivot": pct_ext,
            }

        # =========================================================================
        # TIER 3: RUNAWAY TREND (Stage-2 momentum without recent multi-week base)
        # =========================================================================
        return {
            "status": "runaway_trend",
            "ratio": None,
            "depth": None,
            "t_left": None,
            "t_right": None,
            "breakout_date": None,
            "pct_above_pivot": None,
        }

    def enrich_items(items, is_high=True):
        theme_waves = theme_waves_high if is_high else theme_waves_low

        for item in items:
            clean = item["clean_symbol"]
            last_hit = item["last_hit_date"]
            r_days = item.get("recency_days", 0)

            # Dominant theme assignment (argmax_T W(T))
            st_themes = sym_to_themes.get(clean, [])
            if st_themes:
                best_theme = max(st_themes, key=lambda t: (theme_waves.get(t, 0), t))
                item["sector_wave_theme"] = best_theme
                item["sector_wave_count"] = theme_waves.get(best_theme, 0)
            else:
                item["sector_wave_theme"] = None
                item["sector_wave_count"] = None

            # Get latest market session data (T), falling back to last_hit_date only if delisted prior to latest_date
            m_data = micro_lookup.get((clean, latest_date))
            if not m_data:
                m_data = micro_lookup.get((clean, last_hit))

            if m_data:
                c = float(m_data["close"]) if m_data.get("close") is not None else None
                v = float(m_data["volume"]) if m_data.get("volume") is not None else None
                p_close = float(m_data["prev_close"]) if m_data.get("prev_close") is not None else None
                p5_close = float(m_data["prev_5d_close"]) if m_data.get("prev_5d_close") is not None else None

                if c is not None:
                    item["close"] = round(c, 2)
                    if p_close is not None and p_close > 0:
                        item["pct_1d"] = round(((c - p_close) / p_close) * 100.0, 2)
                    if p5_close is not None and p5_close > 0:
                        item["pct_5d"] = round(((c - p5_close) / p5_close) * 100.0, 2)
                    if v is not None:
                        item["volume"] = v
                        item["turnover_cr"] = round(c * v / 10000000.0, 2)

            # Monthly CPR anchored to latest session's (or last_hit's) prior calendar month
            m_date = m_data.get("trade_date", latest_date) if m_data else latest_date
            try:
                y, m, _ = map(int, m_date.split("-"))
                prev_y, prev_m = (y - 1, 12) if m == 1 else (y, m - 1)
                cpr_tuple = cpr_lookup.get((clean, prev_y, prev_m))
            except Exception:
                cpr_tuple = None

            item_close = item.get("close")

            if cpr_tuple and cpr_tuple[0] is not None and cpr_tuple[1] is not None and cpr_tuple[2] is not None:
                mh, ml, mc = cpr_tuple
                pivot = (mh + ml + mc) / 3.0
                bc = (mh + ml) / 2.0
                tc = 2.0 * pivot - bc
                cpr_top = max(tc, bc)
                cpr_bot = min(tc, bc)
                cpr_width = ((cpr_top - cpr_bot) / pivot) * 100.0 if pivot > 0 else 0.0

                if item_close is not None:
                    if item_close > cpr_top:
                        cpr_pos = "above"
                    elif item_close < cpr_bot:
                        cpr_pos = "below"
                    else:
                        cpr_pos = "inside"
                    cpr_dist_top = ((item_close - cpr_top) / cpr_top) * 100.0 if cpr_top > 0 else 0.0
                else:
                    cpr_pos = None
                    cpr_dist_top = None

                item["cpr_pivot"] = round(pivot, 2)
                item["cpr_top"] = round(cpr_top, 2)
                item["cpr_bot"] = round(cpr_bot, 2)
                item["cpr_width_pct"] = round(cpr_width, 2)
                item["cpr_pos"] = cpr_pos
                item["cpr_dist_top"] = round(cpr_dist_top, 2) if cpr_dist_top is not None else None
            else:
                item["cpr_pivot"] = None
                item["cpr_top"] = None
                item["cpr_bot"] = None
                item["cpr_width_pct"] = None
                item["cpr_pos"] = None
                item["cpr_dist_top"] = None

            # Daily microstructure metrics evaluated on latest session (T)
            if m_data:
                o = m_data.get("open")
                h = m_data.get("high")
                l = m_data.get("low")
                c = m_data.get("close")
                v = m_data.get("volume")
                dq = m_data.get("deliv_qty")
                dp = m_data.get("deliv_pct")
                ema20 = m_data.get("ema_20")
                v_sma20 = m_data.get("vol_sma20")
                dq_sma20 = m_data.get("deliv_qty_sma20")
                p_open = m_data.get("prev_open")
                p_close = m_data.get("prev_close")

                # EMA 20 & Extension
                if ema20 is not None and ema20 > 0 and c is not None:
                    item["ema_20"] = round(float(ema20), 2)
                    item["ema_20_ext"] = round(((c - ema20) / ema20) * 100.0, 2)
                else:
                    item["ema_20"] = None
                    item["ema_20_ext"] = None

                # Volume Surge
                if v is not None and v_sma20 is not None and v_sma20 > 0:
                    item["vol_surge"] = round(float(v) / float(v_sma20), 2)
                else:
                    item["vol_surge"] = None

                # Delivery %, Delivery Surge, and Delivery Streak / 10D History (EQ non-T2T only)
                # Always promote live parquet series onto item['series'] so stale sec_bands.json cannot contradict live T2T state
                _item_series = str(m_data.get("series") or item.get("series") or "").strip().upper()
                if _item_series:
                    item["series"] = _item_series
                if _item_series in _NON_DELIV_SERIES:
                    item["deliv_pct"] = None
                    item["deliv_surge"] = None
                    item["deliv_streak"] = None
                    item["deliv_hist"] = None
                else:
                    item["deliv_pct"] = round(float(dp), 2) if dp is not None else None
                    if dq is not None and dq_sma20 is not None and dq_sma20 > 0:
                        item["deliv_surge"] = round(float(dq) / float(dq_sma20), 2)
                    else:
                        item["deliv_surge"] = None
                    _ds_52w, _dh_52w = _build_deliv_streak_and_hist(
                        symbol_bars_map.get(clean, []), m_date, threshold=60.0, hist_limit=10
                    )
                    item["deliv_streak"] = _ds_52w
                    item["deliv_hist"] = _dh_52w

                # Candle Pattern
                rng = (h - l) if (h is not None and l is not None) else 0.0
                if rng > 0 and c is not None and c > 0 and (rng / c) >= 0.0075 and o is not None and h is not None and l is not None:
                    cr = (c - l) / rng
                    lw = (min(o, c) - l) / rng
                    uw = (h - max(o, c)) / rng
                    body = abs(c - o) / rng

                    if cr >= 0.70 and lw >= 0.50 and uw <= 0.20:
                        item["candle_pattern"] = "hammer"
                    elif c > o and body >= 0.65 and cr >= 0.75:
                        item["candle_pattern"] = "thrust"
                    elif cr <= 0.30 and uw >= 0.50 and lw <= 0.20:
                        item["candle_pattern"] = "rejection"
                    else:
                        item["candle_pattern"] = "normal"
                else:
                    item["candle_pattern"] = "normal"

                # Prior Day Candle Color
                if p_close is not None and p_open is not None:
                    if p_close < p_open:
                        item["prev_color"] = "red"
                    elif p_close > p_open:
                        item["prev_color"] = "green"
                    else:
                        item["prev_color"] = "flat"
                else:
                    item["prev_color"] = None

                # Execution helper levels
                item["today_high"] = round(float(h), 2) if h is not None else None
                item["today_low"] = round(float(l), 2) if l is not None else None
                if item["today_high"] is not None and item["today_low"] is not None and item["today_high"] > 0:
                    item["risk_pct"] = round(((item["today_high"] - item["today_low"]) / item["today_high"]) * 100.0, 2)
                else:
                    item["risk_pct"] = None

                # Circuit lock update for session T
                if h is not None and l is not None:
                    item["is_circuit_locked"] = bool(h == l and abs(item["pct_1d"]) >= 1.9)
                elif item.get("circuit_band") in ("2", "5"):
                    item["is_circuit_locked"] = bool(abs(item["pct_1d"]) >= (float(item["circuit_band"]) - 0.1))

                # Closing Range calculation
                if h is not None and l is not None and c is not None:
                    rng_tot = h - l
                    if rng_tot > 0:
                        item["closing_range"] = round(max(0.0, min(100.0, ((c - l) / rng_tot) * 100.0)), 1)
                    else:
                        item["closing_range"] = 100.0 if (item.get("pct_1d") or 0) >= 0 else 0.0
                else:
                    item["closing_range"] = None

                # Pocket Pivot detection
                item["is_pocket_pivot"] = bool(m_data.get("is_pocket_pivot", False))
            else:
                item["ema_20"] = None
                item["ema_20_ext"] = None
                item["vol_surge"] = None
                item["deliv_pct"] = None
                item["deliv_surge"] = None
                item["deliv_streak"] = None
                item["deliv_hist"] = None
                item["candle_pattern"] = "normal"
                item["prev_color"] = None
                item["today_high"] = None
                item["today_low"] = None
                item["risk_pct"] = None
                item["closing_range"] = None
                item["is_pocket_pivot"] = False

            # Multi-Year Level assignment (High side only)
            if is_high:
                my_tuple = multi_year_lookup.get(clean)
                th = item.get("today_high")
                if my_tuple:
                    cnt, th_pq, m5, m3, m2, ath = my_tuple
                    cmp_high = th if th is not None else th_pq
                    if cmp_high is not None:
                        if cnt >= 1260 and ath is not None and cmp_high >= (ath - 1e-2):
                            item["multi_year_level"] = "ATH"
                        elif cnt >= 1000 and m5 is not None and cmp_high >= (m5 - 1e-2):
                            item["multi_year_level"] = "5Y"
                        elif cnt >= 600 and m3 is not None and cmp_high >= (m3 - 1e-2):
                            item["multi_year_level"] = "3Y"
                        elif cnt >= 400 and m2 is not None and cmp_high >= (m2 - 1e-2):
                            item["multi_year_level"] = "2Y"
                        else:
                            item["multi_year_level"] = None
                    else:
                        item["multi_year_level"] = None
                else:
                    item["multi_year_level"] = None
            else:
                item["multi_year_level"] = None

            # Base gap calculation
            h60 = item.get("history_60d") or []
            c60 = item.get("count_60d") or 0
            stk = item.get("streak") or 0
            if r_days == 0:
                if c60 == 1:
                    item["base_gap_days"] = max(0, len(h60) - 1)
                else:
                    prior_hit = None
                    search_end = max(0, len(h60) - stk - 1)
                    for idx in range(search_end, -1, -1):
                        if h60[idx] == 1:
                            prior_hit = idx
                            break
                    if prior_hit is not None:
                        item["base_gap_days"] = (len(h60) - stk) - 1 - prior_hit
                    else:
                        item["base_gap_days"] = max(0, len(h60) - stk)
            else:
                item["base_gap_days"] = None

            # Setup classification
            if is_high:
                c_pat = item.get("candle_pattern")
                prev_c = item.get("prev_color")
                p1d = item.get("pct_1d") or 0.0
                ema_ext = item.get("ema_20_ext")
                cpr_dist = item.get("cpr_dist_top")
                cpr_pos = item.get("cpr_pos")
                cpr_w = item.get("cpr_width_pct")
                vol_s = item.get("vol_surge")
                bgap = item.get("base_gap_days")

                prev_color_desc = "🔴 Red" if prev_c == "red" else ("🟢 Green" if prev_c == "green" else ("⚪ Flat" if prev_c == "flat" else "—"))

                # 1. hammer_bounce: Today is a Hammer bouncing near 20 EMA or CPR Top
                near_ema_tight = ema_ext is not None and abs(ema_ext) <= 2.5
                near_cpr_tight = cpr_dist is not None and abs(cpr_dist) <= 2.0
                is_hammer = (c_pat == "hammer")

                # 2. shakeout_breakout: Today is 52W High (or thrust >= 1.5%), Yesterday was Red
                is_52w_today = (r_days == 0)
                is_thrust = (c_pat == "thrust" and p1d >= 1.5)

                # 3. one_day_pause: 52W High hit yesterday (recency_days == 1), Today is a rest/pullback bar near 20 EMA / CPR
                near_ema_cpr = (ema_ext is not None and -2.0 <= ema_ext <= 8.0) or (cpr_dist is not None and -2.0 <= cpr_dist <= 6.0) or (cpr_pos in ("above", "inside"))
                is_rest_bar = (c_pat in ("normal", "hammer") or p1d <= 2.5) and (c_pat != "rejection" or p1d >= -3.0)

                # New setups
                is_fresh_base = (r_days == 0 and stk == 1 and ((bgap is not None and bgap >= 20) or c60 == 1) and (vol_s is not None and vol_s >= 1.5))
                is_vcp = (4 <= r_days <= 45 and ema_ext is not None and -2.0 <= ema_ext <= 4.0 and vol_s is not None and vol_s < 0.85)
                is_cpr_coil = (cpr_w is not None and cpr_w <= 2.5 and cpr_pos in ("above", "inside") and vol_s is not None and vol_s < 1.0 and (cpr_pos == "inside" or cpr_dist is None or cpr_dist <= 3.0))

                if is_fresh_base:
                    item["setup_type"] = "fresh_base"
                    item["setup_label"] = f"🌱 Fresh Base ({bgap}D)"
                    item["setup_bar_desc"] = f"T: 🚀 Day 1 | Gap: {bgap}d base"
                elif is_hammer and (near_ema_tight or near_cpr_tight):
                    item["setup_type"] = "hammer_bounce"
                    item["setup_label"] = "🔨 Hammer @ Support"
                    item["setup_bar_desc"] = f"T: 🔨 Pin Bar | T-1: {prev_color_desc}"
                elif prev_c == "red" and (is_52w_today or is_thrust):
                    item["setup_type"] = "shakeout_breakout"
                    item["setup_label"] = "⚡ Shakeout Breakout"
                    item["setup_bar_desc"] = "T: 🚀 Thrust | T-1: 🔴 Red"
                elif r_days == 1 and near_ema_cpr and is_rest_bar:
                    item["setup_type"] = "one_day_pause"
                    item["setup_label"] = "🎯 1D Pause / Retest"
                    item["setup_bar_desc"] = "T: 🔴 Rest | T-1: ⭐ 52W"
                elif is_vcp:
                    item["setup_type"] = "vcp_coiling"
                    item["setup_label"] = "🌀 VCP / Flag"
                    item["setup_bar_desc"] = f"T: 💧 Dry-up ({vol_s}x) | Peak: {r_days}d ago"
                elif is_cpr_coil:
                    item["setup_type"] = "cpr_coiling"
                    item["setup_label"] = "🧱 CPR Coil"
                    item["setup_bar_desc"] = f"T: 🧱 Narrow CPR ({cpr_w}%)"
                elif r_days == 0 and c_pat == "thrust":
                    item["setup_type"] = "fresh_thrust"
                    item["setup_label"] = "🚀 Fresh Thrust"
                    item["setup_bar_desc"] = "T: 🚀 Thrust | T-1: 🟢 Green"
                elif 2 <= r_days <= 5 and ema_ext is not None and 0.0 <= ema_ext <= 6.0:
                    item["setup_type"] = "consolidation_base"
                    item["setup_label"] = f"⏳ {r_days}D Base @ 20EMA"
                    item["setup_bar_desc"] = f"T: Rest | Peak: {r_days}d ago"
                else:
                    item["setup_type"] = "normal"
                    item["setup_label"] = None
                    item["setup_bar_desc"] = None
            else:
                item["setup_type"] = "normal"
                item["setup_label"] = None
                item["setup_bar_desc"] = None

            if is_high:
                # Time Symmetry calculation evaluated at latest session (freezing T_right at bo_idx for completed breakouts)
                eval_date = latest_date
                sym_bars = symbol_bars_map.get(clean, [])
                sym_res = compute_base_time_symmetry(sym_bars, eval_date, streak=item.get("streak", 0))
                item["t_left_sessions"] = sym_res["t_left"]
                item["t_right_sessions"] = sym_res["t_right"]
                item["base_symmetry_ratio"] = sym_res["ratio"]
                item["time_symmetry_status"] = sym_res["status"]
                item["base_depth_pct"] = sym_res["depth"]
                item["breakout_date"] = sym_res.get("breakout_date")
                item["pct_above_pivot"] = sym_res.get("pct_above_pivot")

                # Quant Alpha Composite Score (0-100)
                s_trend = 0
                c20 = item.get("count_20d") or 0
                stk = item.get("streak") or 0
                p5d = item.get("pct_5d") or 0.0
                p1d = item.get("pct_1d") or 0.0

                if c20 >= 10: s_trend += 12
                elif c20 >= 5: s_trend += 9
                elif c20 >= 2: s_trend += 6
                else: s_trend += 3

                if stk >= 5: s_trend += 8
                elif stk >= 2: s_trend += 5
                elif stk == 1: s_trend += 3

                if p5d >= 5.0: s_trend += 6
                elif p5d >= 2.0: s_trend += 4
                elif p5d > 0.0: s_trend += 2

                if p1d > 0: s_trend += 4
                elif p1d == 0: s_trend += 2

                s_vol = 0
                if item.get("is_pocket_pivot"): s_vol += 7
                cr_val = item.get("closing_range")
                if cr_val is not None:
                    if cr_val >= 75.0: s_vol += 8
                    elif cr_val >= 50.0: s_vol += 5
                    elif cr_val >= 25.0: s_vol += 2

                dp_val = item.get("deliv_pct")
                if dp_val is not None:
                    if dp_val >= 50.0: s_vol += 6
                    elif dp_val >= 35.0: s_vol += 4
                    elif dp_val >= 20.0: s_vol += 2

                vs_val = item.get("vol_surge")
                if vs_val is not None:
                    if vs_val >= 1.5: s_vol += 4
                    elif vs_val >= 1.0: s_vol += 2

                s_wave = 0
                sw_val = item.get("sector_wave_count") or 0
                if sw_val >= 4: s_wave += 20
                elif sw_val >= 2: s_wave += 15
                elif sw_val >= 1: s_wave += 10

                s_base = 0
                sym_st = item.get("time_symmetry_status")
                if sym_st == "symmetrical": s_base += 15
                elif sym_st == "runaway_trend":
                    # If runaway momentum originated from an escaped symmetrical base, reward the proven winner!
                    ratio = item.get("base_symmetry_ratio")
                    if ratio is not None and 0.65 <= ratio <= 1.35:
                        s_base += 15
                    else:
                        s_base += 10
                elif sym_st in ("neutral", "forming"): s_base += 10
                elif sym_st == "protracted": s_base += 5
                elif sym_st == "v_shape_trap": s_base += 0

                s_micro = 0
                cpr_p = item.get("cpr_pos")
                if cpr_p == "above": s_micro += 5
                elif cpr_p == "inside": s_micro += 2

                my_l = item.get("multi_year_level")
                if my_l == "ATH": s_micro += 5
                elif my_l in ("5Y", "3Y", "2Y"): s_micro += 3
                else: s_micro += 1

                alpha_total = min(100, max(0, s_trend + s_vol + s_wave + s_base + s_micro))
                item["alpha_score"] = alpha_total
                if alpha_total >= 70:
                    item["alpha_tier"] = "tier1"
                elif alpha_total >= 55:
                    item["alpha_tier"] = "tier2"
                elif alpha_total >= 40:
                    item["alpha_tier"] = "tier3"
                else:
                    item["alpha_tier"] = "tier4"
            else:
                # 52-Week Low items: nullify bullish alpha and base symmetry metrics
                item["t_left_sessions"] = None
                item["t_right_sessions"] = None
                item["base_symmetry_ratio"] = None
                item["time_symmetry_status"] = None
                item["base_depth_pct"] = None
                item["breakout_date"] = None
                item["pct_above_pivot"] = None
                item["alpha_score"] = None
                item["alpha_tier"] = None
                item["is_pocket_pivot"] = False

        if is_high:
            items.sort(key=lambda x: (-x["count_20d"], -x["streak"], -x["count_60d"], -x["pct_1d"]))
        else:
            items.sort(key=lambda x: (-x["count_20d"], -x["streak"], -x["count_60d"], x["pct_1d"]))

    enrich_items(high_items, is_high=True)
    enrich_items(low_items, is_high=False)

    # 5. Section 8 Audit Harness Validation
    print("  Running Section 8 Audit Harness on 52W recurrence dataset...")
    # Invariant 1: Mutual exclusion
    for dt in selected_dates:
        h_set = set(daily_lists[dt]["highs"])
        l_set = set(daily_lists[dt]["lows"])
        overlap = h_set & l_set
        if overlap:
            raise ValueError(f"Section 8 Invariant 1 Violation: {len(overlap)} stocks in both 52W Highs and Lows on {dt}: {overlap}")

    # Invariant 2: Zero ETF & Rights Entitlement leakage
    for dt in selected_dates:
        for sym_formatted in daily_lists[dt]["highs"] + daily_lists[dt]["lows"]:
            raw_sym = sym_formatted.replace(".NS", "")
            if is_etf_or_re(raw_sym):
                raise ValueError(f"Section 8 Invariant 2 Violation: ETF '{raw_sym}' leaked into 52W lists on {dt}")
            if raw_sym.endswith("-RE"):
                raise ValueError(f"Section 8 Invariant 2 Violation: Rights Entitlement '{raw_sym}' leaked on {dt}")

    # Invariant 3: Corporate actions split sanity (POCL, ANGELONE in immediate post-split window)
    for dt in selected_dates:
        l_set = set(s.replace(".NS", "") for s in daily_lists[dt]["lows"])
        if "2026-07-21" <= dt <= "2026-08-15" and "POCL" in l_set:
            raise ValueError(f"Section 8 Invariant 3 Violation: POCL falsely appeared in low52w post-split on {dt}")
        if "2026-02-26" <= dt <= "2026-03-31" and "ANGELONE" in l_set:
            raise ValueError(f"Section 8 Invariant 3 Violation: ANGELONE falsely appeared in low52w post-split on {dt}")

    # Invariant 4: POLICYBZR crash trap
    if "2026-09-24" in daily_lists:
        h24 = set(s.replace(".NS", "") for s in daily_lists["2026-09-24"]["highs"])
        l24 = set(s.replace(".NS", "") for s in daily_lists["2026-09-24"]["lows"])
        if "POLICYBZR" in h24:
            raise ValueError("Section 8 Invariant 4 Violation: POLICYBZR in high52w on crash date 2026-09-24")
        if "POLICYBZR" not in l24:
            raise ValueError("Section 8 Invariant 4 Violation: POLICYBZR missing from low52w on crash date 2026-09-24")

    # Invariant 5: Seasoning (< 252 sessions; LUMINO, SKYWAYS)
    for dt in selected_dates:
        all_today = set(s.replace(".NS", "") for s in daily_lists[dt]["highs"] + daily_lists[dt]["lows"])
        for unseasoned in ["LUMINO", "SKYWAYS"]:
            if unseasoned in all_today:
                raise ValueError(f"Section 8 Invariant 5 Violation: Unseasoned stock '{unseasoned}' appeared on {dt}")

    # Invariant 6: Frequency monotonicity & streak bounds
    for item in high_items + low_items:
        if not (item["count_5d"] <= item["count_10d"] <= item["count_20d"] <= item["count_60d"]):
            raise ValueError(f"Section 8 Invariant 6 Violation: Non-monotonic counts for {item['symbol']}")
        if not (0 <= item["streak"] <= 60):
            raise ValueError(f"Section 8 Invariant 6 Violation: Streak out of bounds ({item['streak']}) for {item['symbol']}")

    # Invariant 7: Microstructure & Confluence Indicators Null-Tolerant Validation
    valid_cpr_pos = {"above", "inside", "below"}
    valid_patterns = {"hammer", "thrust", "rejection", "normal"}
    valid_prev_color = {"red", "green", "flat"}
    for item in high_items + low_items:
        if item.get("cpr_width_pct") is not None and (not isinstance(item["cpr_width_pct"], (int, float)) or item["cpr_width_pct"] < 0):
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid cpr_width_pct ({item.get('cpr_width_pct')}) on {item['symbol']}")
        if item.get("cpr_pos") is not None and item["cpr_pos"] not in valid_cpr_pos:
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid cpr_pos ({item.get('cpr_pos')}) on {item['symbol']}")
        if item.get("vol_surge") is not None and (not isinstance(item["vol_surge"], (int, float)) or item["vol_surge"] < 0):
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid vol_surge ({item.get('vol_surge')}) on {item['symbol']}")
        if item.get("deliv_pct") is not None and (not isinstance(item["deliv_pct"], (int, float)) or item["deliv_pct"] < 0 or item["deliv_pct"] > 100):
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid deliv_pct ({item.get('deliv_pct')}) on {item['symbol']}")
        if item.get("deliv_streak") is not None and (not isinstance(item["deliv_streak"], int) or isinstance(item["deliv_streak"], bool) or item["deliv_streak"] < 0):
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid deliv_streak ({item.get('deliv_streak')}) on {item['symbol']}")
        if item.get("series") in ("BE", "BZ") and (item.get("deliv_streak") is not None or item.get("deliv_hist") is not None):
            raise ValueError(f"Section 8 Invariant 7 Violation: T2T series {item.get('series')} leaked into deliv_streak/deliv_hist on {item['symbol']}")
        if item.get("candle_pattern") is not None and item["candle_pattern"] not in valid_patterns:
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid candle_pattern ({item.get('candle_pattern')}) on {item['symbol']}")
        if item.get("prev_color") is not None and item["prev_color"] not in valid_prev_color:
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid prev_color ({item.get('prev_color')}) on {item['symbol']}")
        if item.get("sector_wave_count") is not None and (not isinstance(item["sector_wave_count"], int) or item["sector_wave_count"] < 0):
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid sector_wave_count ({item.get('sector_wave_count')}) on {item['symbol']}")
        if item.get("risk_pct") is not None and (not isinstance(item["risk_pct"], (int, float)) or item["risk_pct"] < 0):
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid risk_pct ({item.get('risk_pct')}) on {item['symbol']}")
        if item.get("recency_days") is not None and (not isinstance(item["recency_days"], int) or item["recency_days"] < 0):
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid recency_days ({item.get('recency_days')}) on {item['symbol']}")
        valid_setups = {
            "shakeout_breakout",
            "one_day_pause",
            "hammer_bounce",
            "fresh_thrust",
            "consolidation_base",
            "fresh_base",
            "vcp_coiling",
            "cpr_coiling",
            "normal",
        }
        if item.get("setup_type") is not None and item["setup_type"] not in valid_setups:
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid setup_type ({item.get('setup_type')}) on {item['symbol']}")
        if item.get("setup_type") != "normal":
            if not item.get("setup_label") or not isinstance(item.get("setup_label"), str):
                raise ValueError(f"Section 8 Invariant 7 Violation: Missing setup_label for setup {item.get('setup_type')} on {item['symbol']}")
            if not item.get("setup_bar_desc") or not isinstance(item.get("setup_bar_desc"), str):
                raise ValueError(f"Section 8 Invariant 7 Violation: Missing setup_bar_desc for setup {item.get('setup_type')} on {item['symbol']}")
        else:
            if item.get("setup_label") is not None or item.get("setup_bar_desc") is not None:
                raise ValueError(f"Section 8 Invariant 7 Violation: Normal setup should not have label/desc on {item['symbol']}")

        if item.get("multi_year_level") is not None and item["multi_year_level"] not in ("ATH", "5Y", "3Y", "2Y"):
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid multi_year_level ({item.get('multi_year_level')}) on {item['symbol']}")
        if item.get("base_gap_days") is not None and (not isinstance(item["base_gap_days"], int) or item["base_gap_days"] < 0):
            raise ValueError(f"Section 8 Invariant 7 Violation: Invalid base_gap_days ({item.get('base_gap_days')}) on {item['symbol']}")

    print("  ✅ Section 8 Audit Harness: 100% PASSED")

    # 6. Compute & Export EMA Stretch Universe and enrich 52W items
    compute_and_export_ema_stretch_universe(
        output_dir=output_dir,
        chosen_pq=chosen_pq,
        high_items=high_items,
        low_items=low_items,
        latest_date=latest_date,
        cpr_lookup=cpr_lookup,
        sym_to_themes=sym_to_themes,
        terminal_map=terminal_map,
        sec_bands=sec_bands,
        is_etf_or_re=is_etf_or_re,
    )

    final_payload = {
        "metadata": {
            "latest_session": latest_date,
            "window_sessions": len(selected_dates),
            "start_date": selected_dates[0],
            "end_date": latest_date,
            "sector_waves": sector_waves_meta,
            "sector_waves_low": sector_waves_low_meta,
        },
        "dates": selected_dates,
        "highs": high_items,
        "lows": low_items,
        "daily_lists": daily_lists,
    }

    with open(out_file, "w") as f:
        json.dump(final_payload, f, separators=(',', ':'))

    print(f"  OK   market_52w_history.json ({len(high_items)} highs, {len(low_items)} lows across {len(selected_dates)} sessions)")


def ensure_public_symlinks(output_dir: Path):
    """Ensure public/data has symlinks to data subdirectories (breadth, stock_rrg, constituent_performance, market_status)."""
    public_data = output_dir.parent / "public" / "data"
    if not public_data.exists():
        public_data.mkdir(parents=True, exist_ok=True)

    for sub in ["breadth", "stock_rrg", "constituent_performance", "market_status", "history"]:
        link_in_public = public_data / sub
        target = f"../../data/{sub}"
        needs_link = False

        if link_in_public.is_symlink():
            try:
                curr_target = os.readlink(link_in_public)
                if curr_target != target or not link_in_public.exists():
                    link_in_public.unlink()
                    needs_link = True
            except OSError:
                link_in_public.unlink()
                needs_link = True
        elif not link_in_public.exists():
            needs_link = True

        if needs_link:
            try:
                link_in_public.symlink_to(target)
                print(f"  OK   Symlink created: public/data/{sub} -> {target}")
            except Exception as e:
                print(f"  WARN Could not create symlink public/data/{sub}: {e}")
        else:
            print(f"  OK   Symlink valid: public/data/{sub} -> {target}")

    # Ensure sec_bands.json is linked in public/data for client-side F&O gating
    bands_in_public = public_data / "sec_bands.json"
    if not bands_in_public.exists() and (output_dir / "sec_bands.json").exists():
        try:
            bands_in_public.symlink_to("../../data/sec_bands.json")
            print("  OK   Symlink created: public/data/sec_bands.json -> ../../data/sec_bands.json")
        except Exception as e:
            print(f"  WARN Could not create symlink public/data/sec_bands.json: {e}")


def main():
    parser = argparse.ArgumentParser(description="Export CSVs to JSON for nse-industry-insights")
    parser.add_argument("--output", required=True, help="Path to nse-industry-insights/data directory")
    parser.add_argument("--source", default=".", help="Path to nifty-breadth project directory")
    args = parser.parse_args()

    output_dir = Path(args.output)
    source_dir = Path(args.source)

    print(f"\n{'='*50}")
    print(f"NSE Industry Insights — JSON Export")
    print(f"Source : {source_dir.resolve()}")
    print(f"Output : {output_dir.resolve()}")
    print(f"{'='*50}\n")

    # 0. Sync official NSE corporate action symbol changes & update registry
    try:
        from sync_symbol_changes import sync_symbol_changes
        added, total = sync_symbol_changes()
        if added > 0:
            print(f"  [Symbol Registry] Synced {added} new official NSE symbol changes. Total: {total}\n")
    except Exception as e:
        print(f"  (Notice: online symbol sync skipped: {e})\n")

    # 0b. Sync latest NSE ETF list so newly listed AMC ETFs don't leak into IPOs or equity universe
    try:
        from etf_util import sync_etfs_from_nse
        sync_etfs_from_nse()
    except Exception as e:
        print(f"  (Notice: online ETF sync skipped: {e})\n")

    # 0c. Sync latest NSE security master price bands/series so sec_bands.json stays fresh
    try:
        from price_bands_util import sync_sec_bands_from_nse
        sync_sec_bands_from_nse()
    except Exception as e:
        print(f"  (Notice: online sec_bands sync skipped: {e})\n")

    print("Exporting breadth CSV files...")
    export_all_breadth_files(output_dir, source_dir)

    print("\nExporting market status...")
    export_json_file(output_dir, source_dir, "market_status_latest.json", "market_status", "market_status_latest.json")
    ms_out = output_dir / "market_status" / "market_status_latest.json"
    if ms_out.exists():
        try:
            root_dir = Path(__file__).resolve().parent.parent
            scripts_dir = Path(__file__).resolve().parent
            if str(root_dir) not in sys.path:
                sys.path.insert(0, str(root_dir))
            if str(scripts_dir) not in sys.path:
                sys.path.insert(0, str(scripts_dir))

            from symbol_change_util import get_terminal_symbol_map
            t_map = get_terminal_symbol_map()
            with open(ms_out, "r") as f:
                ms_data = json.load(f)
            
            # 1. Map ALL tickers across all themes and indices to active terminal symbols (deduplicated)
            known_ticker_bucket: dict[str, str] = {}
            for entry_name, entry in ms_data.items():
                if isinstance(entry, dict):
                    seen_in_entry: set[str] = set()
                    for list_key in ("above", "below", "new_stock"):
                        if list_key in entry and isinstance(entry[list_key], list):
                            mapped_unique = []
                            for s in entry[list_key]:
                                norm = f"{t_map.get(s.replace('.NS', ''), s.replace('.NS', ''))}.NS"
                                if norm not in seen_in_entry:
                                    seen_in_entry.add(norm)
                                    mapped_unique.append(norm)
                                    known_ticker_bucket.setdefault(norm, list_key)
                            entry[list_key] = mapped_unique

            # 2. Verify industry theme constituent completeness without corrupting "above" counts
            from industry_themes import INDUSTRY_THEMES
            for th_name, th_stocks in INDUSTRY_THEMES.items():
                if th_name in ms_data and isinstance(ms_data[th_name], dict):
                    entry = ms_data[th_name]
                    curr_stocks = set(entry.get("above", []) + entry.get("below", []) + entry.get("new_stock", []))
                    for target_s in th_stocks:
                        mapped_target = f"{t_map.get(target_s.replace('.NS', ''), target_s.replace('.NS', ''))}.NS"
                        if mapped_target not in curr_stocks:
                            bucket = known_ticker_bucket.get(mapped_target)
                            if bucket:
                                entry.setdefault(bucket, []).append(mapped_target)
                            else:
                                print(f"  WARN: {th_name} missing {mapped_target} from breadth status; skipping blind bucket assignment.")
            
            with open(ms_out, "w") as f:
                json.dump(ms_data, f, indent=2)
        except Exception as e:
            print(f"  Notice: market_status harmonization: {e}")

    print("\nExporting constituent performance & dynamic IPO cohort...")
    export_constituent_performance(output_dir, source_dir)

    print("\nExporting performance summary...")
    export_performance_summary(output_dir, source_dir)

    print("\nExporting 52W High/Low recurrence history...")
    export_52w_high_low_history(output_dir, source_dir)

    print("\nExporting RRG Data...")
    export_rrg_data(output_dir, source_dir)

    print("\nExporting Stock-Level RRG Data...")
    try:
        import subprocess
        script_path = Path(__file__).parent / "export_stock_rrg.py"
        subprocess.run([sys.executable, str(script_path), "--output", str(output_dir), "--source", str(source_dir)], check=True)
    except Exception as e:
        print(f"  ERR Stock RRG export: {e}")

    print("\nExporting Master Daily Breadth History & Forecaster...")
    try:
        import subprocess
        history_script = Path(__file__).parent / "export_daily_breadth_history.py"
        subprocess.run([sys.executable, str(history_script), "--output", str(output_dir)], check=True)
    except Exception as e:
        print(f"  ERR Daily Breadth History export: {e}")

    print("\nGenerating manifest...")
    generate_manifest(output_dir)

    print("\nGenerating stock search index...")
    export_stock_search_index(output_dir)

    print("\nEnsuring public/data symlinks...")
    ensure_public_symlinks(output_dir)

    print(f"\n✓ Export complete → {output_dir.resolve()}")
    os._exit(0)


if __name__ == "__main__":
    main()
