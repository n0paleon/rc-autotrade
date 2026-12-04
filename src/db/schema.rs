use rusqlite::Connection;

/// The single trading switch. `dry_run` and `paused` stay in the table as
/// read-only mirrors so a pre-v8 build keeps seeing a coherent pair of flags;
/// see `Mode::legacy_flags`.
pub const MODE_OFF: &str = "off";
pub const MODE_SHADOW: &str = "shadow";
pub const MODE_LIVE: &str = "live";

pub const SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS session (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  access_token    TEXT NOT NULL DEFAULT '',
  refresh_token   TEXT NOT NULL DEFAULT '',
  cookie          TEXT NOT NULL DEFAULT '',
  source          TEXT,
  updated_at      INTEGER,
  last_refresh_at INTEGER,
  refresh_count   INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  id                    INTEGER PRIMARY KEY CHECK (id = 1),
  delay_per_order       INTEGER NOT NULL,
  max_orders_per_minute INTEGER NOT NULL,
  dry_run               INTEGER NOT NULL DEFAULT 0,
  auto_refresh          INTEGER NOT NULL DEFAULT 1,
  paused                INTEGER NOT NULL DEFAULT 0,
  -- Added in schema v8: the only field that decides behaviour. The two columns
  -- above are kept in sync as mirrors for pre-v8 readers. The default is
  -- shadow so a row inserted without an explicit mode can never arm trading.
  mode                  TEXT NOT NULL DEFAULT 'shadow',
  -- Added after schema v8: percentage of headroom added to the purchase
  -- request's totalPrice so the marketplace can fill the whole order instead of
  -- a partial slice.
  total_price_markup_pct REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS targets (
  item_id              TEXT PRIMARY KEY,
  label                TEXT NOT NULL DEFAULT '',
  item_type            TEXT NOT NULL DEFAULT 'mutation_component',
  rarity_color         TEXT,
  target_price         REAL NOT NULL,
  desired_qty          INTEGER NOT NULL,
  high_stock_threshold INTEGER NOT NULL,
  min_acceptable_qty   INTEGER NOT NULL,
  allow_partial_order  INTEGER NOT NULL DEFAULT 1,
  active               INTEGER NOT NULL DEFAULT 1,
  -- Added after schema v8: derive the ceiling from the tracked market level.
  -- The column names are deliberately not `auto_target*`; a pre-v8 build drops
  -- those on every open (see the migration below) and would erase a target's
  -- setting on every boot.
  auto_price              INTEGER NOT NULL DEFAULT 0,
  auto_price_discount_pct REAL NOT NULL DEFAULT 40,
  auto_price_cap          REAL,
  -- Lowest tracked market level this target may still buy at. NULL = no floor.
  min_market_price        REAL,
  created_at           INTEGER,
  updated_at           INTEGER
);

CREATE TABLE IF NOT EXISTS stats (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  since       INTEGER NOT NULL,
  profit_rlt  REAL NOT NULL DEFAULT 0,
  spent_rlt   REAL NOT NULL DEFAULT 0,
  bought      INTEGER NOT NULL DEFAULT 0,
  filled      INTEGER NOT NULL DEFAULT 0,
  -- Non-negative-profit fills; the session winrate numerator.
  wins        INTEGER NOT NULL DEFAULT 0,
  failed      INTEGER NOT NULL DEFAULT 0,
  orders_sent INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
  id           TEXT PRIMARY KEY,
  order_id     TEXT,
  item_id      TEXT NOT NULL DEFAULT '',
  label        TEXT NOT NULL DEFAULT '',
  qty          INTEGER NOT NULL DEFAULT 0,
  requested_qty INTEGER,
  stock_at_trigger INTEGER,
  unit_price   REAL NOT NULL DEFAULT 0,
  total_price  REAL NOT NULL DEFAULT 0,
  target_price REAL NOT NULL DEFAULT 0,
  profit_rlt   REAL NOT NULL DEFAULT 0,
  status       TEXT NOT NULL,
  at           INTEGER NOT NULL,
  latency_ms   INTEGER,
  timings      TEXT,
  raw_events   TEXT,
  note         TEXT,
  message      TEXT
);

CREATE INDEX IF NOT EXISTS orders_at ON orders (at DESC);
CREATE INDEX IF NOT EXISTS orders_item_at ON orders (item_id, at DESC);
-- The loot log pages on `at` with `id` as the tiebreak. Without both columns in
-- the index SQLite sorts every page through a temp B-tree.
CREATE INDEX IF NOT EXISTS orders_at_id ON orders (at DESC, id DESC);

CREATE TABLE IF NOT EXISTS report_products (
  product_key TEXT PRIMARY KEY,
  item_id     TEXT NOT NULL DEFAULT '',
  label       TEXT NOT NULL DEFAULT '',
  fills       INTEGER NOT NULL DEFAULT 0,
  -- Fills that broke even or made profit. Losing fills are not wins.
  wins        INTEGER NOT NULL DEFAULT 0,
  failed      INTEGER NOT NULL DEFAULT 0,
  qty         INTEGER NOT NULL DEFAULT 0,
  -- Units an order asked for but never obtained. Unlike `qty` (fulfilled
  -- units) it is only meaningful next to `failed`.
  failed_qty  INTEGER NOT NULL DEFAULT 0,
  spent_rlt   REAL NOT NULL DEFAULT 0,
  profit_rlt  REAL NOT NULL DEFAULT 0,
  first_at    INTEGER NOT NULL,
  last_at     INTEGER NOT NULL
);

-- One saved rule/sort per deck table. Additive: a database written by an older
-- build simply has no rows, and an older build ignores the table.
CREATE TABLE IF NOT EXISTS table_filters (
  id         TEXT PRIMARY KEY,
  expression TEXT NOT NULL DEFAULT '',
  sort_key   TEXT,
  -- 'asc' | 'desc'; NULL means natural order (the deck's own ranking).
  sort_dir   TEXT,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS market_snapshot (
  item_id           TEXT PRIMARY KEY REFERENCES targets (item_id) ON DELETE CASCADE,
  last_price        REAL,
  last_stock        INTEGER,
  allowed_price_min REAL,
  allowed_price_max REAL,
  allowed_at        INTEGER,
  item_type         TEXT,
  -- Last auto-price level tracked before shutdown.
  auto_level        REAL,
  auto_level_at     INTEGER,
  seen_at           INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS price_points (
  item_id    TEXT NOT NULL,
  bucket_at  INTEGER NOT NULL,
  price      REAL NOT NULL,
  low_price  REAL,
  high_price REAL,
  raw_low_price  REAL,
  raw_high_price REAL,
  fill_price REAL,
  fill_qty   REAL,
  fill_approx INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, bucket_at)
) WITHOUT ROWID;

-- Retention deletes by time alone, which the (item_id, bucket_at) primary key
-- cannot serve: without this index every prune scans the whole table.
CREATE INDEX IF NOT EXISTS price_points_bucket_at ON price_points (bucket_at);

-- Raw per-frame best-ask ticks for offline replay. Additive: older builds that
-- know schema v8 simply ignore the table, so `user_version` stays put. The
-- minute series above is what the deck and the planner use; this table exists
-- only to answer sub-minute questions (accident lifetime, real frame gaps) that
-- a one-minute row cannot. Retention is short (see TICK_RETENTION_DAYS).
CREATE TABLE IF NOT EXISTS price_ticks (
  item_id    TEXT NOT NULL,
  at         INTEGER NOT NULL,
  price      REAL NOT NULL,
  stock      INTEGER NOT NULL,
  total_count INTEGER,
  healthy    INTEGER NOT NULL,
  base_target REAL NOT NULL,
  auto_price INTEGER NOT NULL,
  discount_pct REAL NOT NULL,
  auto_cap   REAL,
  PRIMARY KEY (item_id, at)
) WITHOUT ROWID;

-- Retention deletes by time alone, which the (item_id, at) primary key cannot
-- serve; without this index every prune scans the table.
CREATE INDEX IF NOT EXISTS price_ticks_at ON price_ticks (at);

-- Market-frame activity, one row per 5-minute bucket. Additive: older builds
-- that know schema v7 simply ignore the table, so `user_version` stays put.
CREATE TABLE IF NOT EXISTS event_points (
  bucket_at INTEGER PRIMARY KEY,
  events    INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- Per-item market-frame activity, one row per item per hour. Keyed by item id
-- instead of a single counter so the item monitor can rank the busiest ids in
-- any date range, including ids that were never added to the target fleet.
-- Additive like `event_points`; `user_version` does not move.
CREATE TABLE IF NOT EXISTS item_event_points (
  item_id     TEXT NOT NULL,
  bucket_at   INTEGER NOT NULL,
  item_type   TEXT,
  events      INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER,
  -- Best ask extremes for this slice. Stored per bucket, not per item, so the
  -- monitor can fold only the buckets inside the requested range.
  min_price   REAL,
  max_price   REAL,
  PRIMARY KEY (item_id, bucket_at)
) WITHOUT ROWID;

-- Retention deletes by time alone, which the (item_id, bucket_at) primary key
-- cannot serve. Mirrors `price_points_bucket_at`.
CREATE INDEX IF NOT EXISTS item_event_points_bucket_at ON item_event_points (bucket_at);

-- Last-seen metadata for every marketplace item the feed has shown, including
-- ids that never entered the target fleet. The name is resolved lazily from
-- item-info and cached here so the monitor can print a product name instead of
-- a 24-character id without calling upstream on every render.
CREATE TABLE IF NOT EXISTS item_catalog (
  item_id      TEXT PRIMARY KEY,
  item_type    TEXT NOT NULL DEFAULT 'mutation_component',
  label        TEXT NOT NULL DEFAULT '',
  rarity       TEXT,
  rarity_color TEXT,
  first_seen_at INTEGER,
  last_seen_at  INTEGER,
  resolved_at   INTEGER,
  attempts      INTEGER NOT NULL DEFAULT 0,
  last_attempt_at INTEGER
);
"#;

pub(super) fn column_exists(
    conn: &Connection,
    table: &str,
    column: &str,
) -> Result<bool, rusqlite::Error> {
    let mut statement = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let name: String = row.get(1)?;
        if name == column {
            return Ok(true);
        }
    }
    Ok(false)
}

fn add_column_if_missing(
    conn: &Connection,
    table: &str,
    column: &str,
    definition: &str,
) -> Result<bool, rusqlite::Error> {
    if column_exists(conn, table, column)? {
        return Ok(false);
    }
    conn.execute_batch(&format!(
        "ALTER TABLE {table} ADD COLUMN {column} {definition}"
    ))?;
    Ok(true)
}

/// Forward-only upgrades for databases created by older builds.
pub(super) fn migrate(conn: &Connection) -> Result<(), rusqlite::Error> {
    add_column_if_missing(conn, "price_points", "fill_price", "REAL")?;
    add_column_if_missing(conn, "price_points", "fill_qty", "REAL")?;
    add_column_if_missing(
        conn,
        "price_points",
        "fill_approx",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    add_column_if_missing(conn, "price_points", "low_price", "REAL")?;
    add_column_if_missing(conn, "price_points", "high_price", "REAL")?;
    add_column_if_missing(conn, "price_points", "raw_low_price", "REAL")?;
    add_column_if_missing(conn, "price_points", "raw_high_price", "REAL")?;
    add_column_if_missing(conn, "orders", "timings", "TEXT")?;
    add_column_if_missing(conn, "orders", "raw_events", "TEXT")?;
    // Separate the sent quantity from the quantity actually obtained. Old
    // filled rows only recorded the fill count in `qty`, so the sent quantity
    // is unrecoverable there; those rows keep NULL and the UI falls back to
    // `qty`. Failed rows already stored the attempted quantity in `qty` and
    // obtained nothing, so they can be backfilled exactly: preserve `qty`
    // into `requested_qty`, then zero `qty` because the fulfillment result
    // event count for a failure is 0.
    add_column_if_missing(conn, "orders", "requested_qty", "INTEGER")?;
    // Stock available when the signal triggered. Rows written before this
    // column existed keep NULL and the loot log renders "—".
    add_column_if_missing(conn, "orders", "stock_at_trigger", "INTEGER")?;
    conn.execute_batch(
        "UPDATE orders SET requested_qty = qty WHERE requested_qty IS NULL AND status = 'failed'",
    )?;
    // Correct the legacy double-meaning: old failed rows stored the attempted
    // count in qty. That count now lives in requested_qty, so zero qty for
    // failed rows to match the fulfillment event count (0 obtained).
    conn.execute_batch("UPDATE orders SET qty = 0 WHERE status = 'failed'")?;

    // Units that were asked for and never obtained, per product. The loot log
    // still holds every failed attempt, so an upgraded database can rebuild the
    // column exactly instead of starting it at 0. This runs after the
    // `requested_qty` backfill above: that column is the attempted quantity for
    // both legacy and current failed rows.
    if add_column_if_missing(
        conn,
        "report_products",
        "failed_qty",
        "INTEGER NOT NULL DEFAULT 0",
    )? {
        conn.execute_batch(
            "UPDATE report_products AS p SET failed_qty = COALESCE((
                 SELECT SUM(COALESCE(o.requested_qty, 0)) FROM orders o
                 WHERE o.status = 'failed' AND (
                   CASE
                     WHEN trim(o.item_id) <> '' THEN lower(trim(o.item_id))
                     WHEN trim(o.label) <> '' THEN 'label:' || lower(trim(o.label))
                     ELSE 'unknown'
                   END
                 ) = p.product_key
             ), 0)",
        )?;
    }

    // The session winrate has the same definition as the report winrate. An
    // upgraded database rebuilds it from the loot log instead of showing 0%.
    if add_column_if_missing(conn, "stats", "wins", "INTEGER NOT NULL DEFAULT 0")? {
        conn.execute_batch(
            "UPDATE stats SET wins = (
                 SELECT COUNT(*) FROM orders
                 WHERE status <> 'failed' AND profit_rlt >= 0
             ) WHERE id = 1",
        )?;
    }

    // Wins are the non-negative-profit fills behind the report winrate. The loot
    // log keeps every order's profit, so an upgraded database can rebuild the
    // counter exactly instead of reporting 0% until the next fill.
    if add_column_if_missing(
        conn,
        "report_products",
        "wins",
        "INTEGER NOT NULL DEFAULT 0",
    )? {
        conn.execute_batch(
            "UPDATE report_products AS p SET wins = COALESCE((
                 SELECT COUNT(*) FROM orders o
                 WHERE o.status <> 'failed' AND o.profit_rlt >= 0 AND (
                   CASE
                     WHEN trim(o.item_id) <> '' THEN lower(trim(o.item_id))
                     WHEN trim(o.label) <> '' THEN 'label:' || lower(trim(o.label))
                     ELSE 'unknown'
                   END
                 ) = p.product_key
             ), 0)",
        )?;
    }

    // The auto-target feature is gone; drop its columns if a legacy DB has them.
    for column in ["auto_target", "auto_target_margin_pct"] {
        if column_exists(conn, "targets", column)? {
            conn.execute_batch(&format!("ALTER TABLE targets DROP COLUMN {column}"))?;
        }
    }

    // Auto price (the current feature, distinct from the removed v3 columns:
    // it tracks a market level instead of the marketplace floor). Existing
    // databases start with it off, so an upgrade never changes a ceiling.
    add_column_if_missing(conn, "targets", "auto_price", "INTEGER NOT NULL DEFAULT 0")?;
    add_column_if_missing(
        conn,
        "targets",
        "auto_price_discount_pct",
        "REAL NOT NULL DEFAULT 40",
    )?;
    add_column_if_missing(conn, "targets", "auto_price_cap", "REAL")?;
    add_column_if_missing(conn, "targets", "min_market_price", "REAL")?;

    // The tracked level survives a restart in the market snapshot, so boot
    // resumes the same ceiling instead of waiting for a fresh bucket.
    add_column_if_missing(conn, "market_snapshot", "auto_level", "REAL")?;
    add_column_if_missing(conn, "market_snapshot", "auto_level_at", "INTEGER")?;

    // The item monitor rotates its name-resolution batch by attempt count, so a
    // few unnameable ids cannot starve the rest of the table. A database created
    // before these columns existed gets them here.
    add_column_if_missing(
        conn,
        "item_catalog",
        "attempts",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    add_column_if_missing(conn, "item_catalog", "last_attempt_at", "INTEGER")?;

    // Per-range price extremes on the item monitor. Old buckets simply have no
    // price recorded and render "—" until a new frame folds one into them.
    add_column_if_missing(conn, "item_event_points", "min_price", "REAL")?;
    add_column_if_missing(conn, "item_event_points", "max_price", "REAL")?;

    // Schema v8 unifies `paused` + `dry_run` into `settings.mode`. When the
    // upgrade has to do the mapping, the two legacy columns are still the
    // source of truth, so translate them once and rewrite the mirrors from the
    // resulting mode. Otherwise the old flags would contradict `mode`.
    if add_column_if_missing(
        conn,
        "settings",
        "mode",
        &format!("TEXT NOT NULL DEFAULT '{MODE_LIVE}'"),
    )? {
        conn.execute_batch(&format!(
            "UPDATE settings SET mode = CASE
                 WHEN paused <> 0 THEN '{MODE_OFF}'
                 WHEN dry_run <> 0 THEN '{MODE_SHADOW}'
                 ELSE '{MODE_LIVE}'
             END WHERE id = 1"
        ))?;
    }
    conn.execute_batch(&format!(
        "UPDATE settings SET
             dry_run = CASE mode WHEN '{MODE_LIVE}' THEN 0 ELSE 1 END,
             paused  = CASE mode WHEN '{MODE_OFF}' THEN 1 ELSE 0 END
         WHERE id = 1"
    ))?;

    // Fulfillment headroom. Existing databases start at 0 (off), so an
    // upgrade never raises the price ceiling of a running worker.
    add_column_if_missing(
        conn,
        "settings",
        "total_price_markup_pct",
        "REAL NOT NULL DEFAULT 0",
    )?;
    Ok(())
}
