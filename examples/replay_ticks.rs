//! Offline replay of the auto-price tracker over captured raw ticks.
//!
//! Usage:
//!   cargo run --release --example replay_ticks -- <db-path> [days]
//!
//! Prints one JSON document with the tick-stream diagnostics (real frame gaps,
//! accident lifetimes, bucket occupancy) and one sweep row per bucket/dwell/tau/
//! regime/latency combination. Feed it a copy of the worker database; the tool
//! opens it read-only and never touches the live one.

use std::path::PathBuf;

use serde_json::json;

fn main() {
    let arguments: Vec<String> = std::env::args().collect();
    let path = PathBuf::from(
        arguments
            .get(1)
            .cloned()
            .unwrap_or_else(|| "data/rollercoin.db".to_string()),
    );
    let days: i64 = arguments
        .get(2)
        .and_then(|value| value.parse().ok())
        .unwrap_or(2);
    let since = rollercoin_worker::store::now_ms() - days * 86_400_000;

    let items = match rollercoin_worker::tick_replay::load_ticks(&path, since) {
        Ok(items) => items,
        Err(error) => {
            eprintln!("could not load ticks from {}: {error}", path.display());
            std::process::exit(1);
        }
    };
    let real_fills =
        rollercoin_worker::tick_replay::load_real_fills(&path, since).unwrap_or_default();
    let diagnostics = rollercoin_worker::tick_replay::diagnostics(&items);
    let grid = rollercoin_worker::tick_replay::default_grid();
    let rows = rollercoin_worker::tick_replay::sweep(&items, &real_fills, &grid);

    let document = json!({
        "windowDays": days,
        "diagnostics": diagnostics,
        "params": {"discountPct": rollercoin_worker::constants::AUTO_PRICE_DEFAULT_DISCOUNT_PCT},
        "rows": rows,
    });
    match serde_json::to_string_pretty(&document) {
        Ok(text) => println!("{text}"),
        Err(error) => eprintln!("could not encode report: {error}"),
    }
}
