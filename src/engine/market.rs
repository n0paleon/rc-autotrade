use serde_json::Value;

use crate::constants::PRICE_HISTORY_LIMIT;
use crate::depth::estimate_fill_price_sorted;
use crate::events::{Kind, UpstreamEvent, normalize_upstream_event};
use crate::model::Target;
use crate::rules::{Action, Plan, plan_order};
use crate::store::Store;
use crate::trend::Point;

use super::minute::MinuteAgg;
use super::reconcile::price_key;
use super::runtime::ScanState;
use super::{
    Engine, EngineEvent, MarketTick, SCAN_LOG_INTERVAL_MS, SCAN_LOG_MIN_INTERVAL_MS, label_for,
};

impl Engine {
    pub fn handle_frame(
        &mut self,
        store: &mut Store,
        raw: &Value,
        received_at: i64,
        has_token: bool,
    ) -> Vec<EngineEvent> {
        self.has_token = has_token;
        let event = normalize_upstream_event(raw);
        match event.kind {
            Kind::Market => {
                let Some(item_id) = event.item_id.clone() else {
                    return Vec::new();
                };
                // The item monitor ranks every id the RLT market shows, not
                // just the ones on the target fleet, so the frame is counted
                // before the target lookup below can return early.
                if event
                    .currency
                    .as_deref()
                    .is_none_or(|currency| currency == "RLT")
                {
                    // The ladder is sorted cheapest-first, so the first listing
                    // is the frame's market price. Folding it into the same
                    // bucket as the frame count keeps the monitor's price
                    // extremes in step with the activity it describes.
                    let best_price = event.listings.first().map(|listing| listing.unit_price);
                    store.note_item_event_priced(
                        &item_id,
                        event.item_type.as_deref(),
                        received_at,
                        best_price,
                    );
                }
                self.handle_market(store, &event, &item_id, raw, received_at)
            }
            Kind::Fill => self.handle_fill(store, &event, raw, received_at),
            Kind::Other => {
                self.logger.debug_lazy("engine", || {
                    format!(
                        "ignoring '{}' frame: no market ladder or fill shape",
                        event.cmd
                    )
                });
                Vec::new()
            }
        }
    }

    fn handle_market(
        &mut self,
        store: &mut Store,
        event: &UpstreamEvent,
        item_id: &str,
        raw: &Value,
        received_at: i64,
    ) -> Vec<EngineEvent> {
        let Some(config) = store.find_config(item_id).cloned() else {
            self.logger.debug_lazy("engine", || {
                format!("frame for {item_id} ignored: not a target")
            });
            return Vec::new();
        };
        if let Some(currency) = &event.currency
            && currency != "RLT"
        {
            self.logger.debug_lazy("engine", || {
                format!("{item_id} ignored: currency {currency} is not RLT")
            });
            return Vec::new();
        }

        if let Some(item_type) = &event.item_type
            && config.item_type != *item_type
        {
            store.update_item_type(&config.item_id, item_type);
        }

        let Some(best) = event.listings.first().copied() else {
            self.logger.debug_lazy("engine", || {
                format!("{} frame has no listings", config.item_id)
            });
            return Vec::new();
        };

        let now = self.now();
        let signal_at = received_at;
        let handle_at = now;
        let desired_qty = config.desired_qty;
        let label = label_for(Some(&config), &config.item_id);
        let currency = event.currency.as_deref().unwrap_or("RLT");
        let item_type = event
            .item_type
            .clone()
            .unwrap_or_else(|| config.item_type.clone());

        let allowed_min = event.allowed_price_min;
        let allowed_max = event.allowed_price_max;
        let bucket = now.div_euclid(60_000) * 60_000;
        let listings: Vec<crate::depth::Listing> = event
            .listings
            .iter()
            .map(|listing| crate::depth::Listing {
                price: listing.unit_price,
                quantity: listing.quantity,
            })
            .collect();
        let rest = event.rest.map(|rest| crate::depth::Listing {
            price: rest.unit_price,
            quantity: rest.quantity,
        });
        // The normaliser already sorted the ladder cheapest-first, so the depth
        // model can consume it directly instead of copying and sorting again.
        let fill = estimate_fill_price_sorted(&listings, rest, desired_qty);

        let mut events = Vec::new();
        let (
            trend_json,
            allowed_min,
            allowed_max,
            allowed_at,
            close,
            low,
            high,
            raw_low,
            raw_high,
            finalized,
        ) = {
            let runtime = self.runtime_for(&config.item_id, desired_qty);
            runtime.last_price = Some(best.unit_price);
            // Raw upstream depth. Kept untouched by fills on purpose: this field
            // feeds the snapshot and the trend's book size, and both must show
            // what the market reported, not a local prediction.
            runtime.last_stock = Some(best.quantity);
            runtime.last_seen_at = Some(now);
            runtime.live_seen_at = Some(now);
            runtime.seen_at = Some(now);
            runtime.stale = false;
            runtime.item_type = Some(item_type.clone());
            if allowed_min.is_some() {
                runtime.allowed_price_min = allowed_min;
            }
            if allowed_max.is_some() {
                runtime.allowed_price_max = allowed_max;
            }
            if allowed_min.is_some() || allowed_max.is_some() {
                runtime.allowed_at = Some(now);
            }

            // The stored close is the duration-weighted median of this minute,
            // not the last frame. Rolling into a new minute finalises the one
            // that just ended so its final write is exact.
            let (close, low, high, raw_low, raw_high, finalized) = match runtime.minute.take() {
                Some(mut agg) if agg.bucket == bucket => {
                    let close = agg.observe(now, best.unit_price);
                    let (low, high) = (agg.low, agg.high);
                    let (raw_low, raw_high) = (agg.raw_low, agg.raw_high);
                    runtime.minute = Some(agg);
                    (close, low, high, raw_low, raw_high, None)
                }
                Some(mut agg) if agg.bucket < bucket => {
                    let old_bucket = agg.bucket;
                    let old_close = agg.close();
                    let finalized = (
                        old_bucket,
                        old_close,
                        agg.low,
                        agg.high,
                        agg.raw_low,
                        agg.raw_high,
                    );
                    // The settled level held from the bucket boundary until
                    // this frame, so the new minute starts there.
                    let mut next = MinuteAgg::start(bucket, agg.settled, bucket);
                    let close = next.observe(now, best.unit_price);
                    let (low, high) = (next.low, next.high);
                    let (raw_low, raw_high) = (next.raw_low, next.raw_high);
                    runtime.minute = Some(next);
                    (close, low, high, raw_low, raw_high, Some(finalized))
                }
                _ => {
                    let mut agg = MinuteAgg::start(bucket, best.unit_price, now);
                    let close = agg.observe(now, best.unit_price);
                    let (low, high) = (agg.low, agg.high);
                    let (raw_low, raw_high) = (agg.raw_low, agg.raw_high);
                    runtime.minute = Some(agg);
                    (close, low, high, raw_low, raw_high, None)
                }
            };
            if let Some((old_bucket, old_close, _, _, _, _)) = finalized
                && let Some(point) = runtime
                    .history
                    .iter_mut()
                    .find(|point| point.t == old_bucket)
            {
                point.p = old_close;
            }
            match runtime.history.last_mut() {
                Some(point) if point.t == bucket => point.p = close,
                _ => {
                    runtime.history.push(Point {
                        t: bucket,
                        p: close,
                    });
                    if runtime.history.len() > PRICE_HISTORY_LIMIT {
                        let excess = runtime.history.len() - PRICE_HISTORY_LIMIT;
                        runtime.history.drain(0..excess);
                    }
                }
            }

            if runtime.fill_qty_for != desired_qty {
                runtime.fill_history.clear();
                runtime.fill_qty_for = desired_qty;
                runtime.last_fill = None;
            }
            runtime.last_fill = fill;
            if let Some(fill) = fill {
                let last = runtime.fill_history.last().copied();
                match last {
                    Some(point) if point.t >= bucket => {
                        if let Some(point) = runtime.fill_history.last_mut() {
                            point.p = fill.price;
                        }
                    }
                    _ => {
                        runtime.fill_history.push(Point {
                            t: bucket,
                            p: fill.price,
                        });
                        if runtime.fill_history.len() > PRICE_HISTORY_LIMIT {
                            let excess = runtime.fill_history.len() - PRICE_HISTORY_LIMIT;
                            runtime.fill_history.drain(0..excess);
                        }
                    }
                }
            }

            // Rebuilds the model only when it has expired; the serialised form
            // is cached next to it, so the frame path only clones a string.
            let _ = Self::compute_trend(&config, runtime, now, false);
            (
                runtime.trend_json.clone(),
                runtime.allowed_price_min,
                runtime.allowed_price_max,
                runtime.allowed_at,
                close,
                low,
                high,
                raw_low,
                raw_high,
                finalized,
            )
        };

        // Auto price is resolved before anything is decided *and* before the
        // observation is fed back: the frame must be judged against the ceiling
        // that existed when it arrived, otherwise a cheap frame could trigger a
        // buy and reprice the ceiling with the same tick.
        let settings = store.state.settings;
        let healthy = {
            let runtime = self.runtime_for(&config.item_id, desired_qty);
            settings.mode.plans()
                && !runtime.inflight
                && now >= runtime.blocked_until
                && runtime.reconcile.is_none()
        };
        let auto_price = self.auto_price_for_frame(&config, now, best.unit_price, healthy);
        let effective_target = auto_price.ceiling;
        // The floor guard compares a *robust* level, never the raw best ask that
        // selected the ladder rung: a bait listing under the ceiling must not
        // read as the market crashing through the operator's floor. Auto targets
        // use the tracked EMA level; manual ones use the stored minute close the
        // chart already plots.
        let market_level = auto_price.level.unwrap_or(close);
        let at_market_floor = config
            .min_market_price
            .is_some_and(|floor| floor > 0.0 && market_level <= floor);
        let below_market_floor = config
            .min_market_price
            .is_some_and(|floor| floor > 0.0 && market_level < floor);

        // Replay capture: one row per handled frame, including the config of
        // that moment. It stays off the hot path (an in-memory push) and the
        // wiring flushes it in batches; see `price_ticks`.
        self.record_tick(crate::model::PriceTick {
            item_id: config.item_id.clone(),
            at: now,
            price: best.unit_price,
            stock: best.quantity,
            total_count: event.total_count,
            healthy,
            base_target: config.target_price,
            auto_price: config.auto_price,
            discount_pct: config.auto_price_discount_pct,
            cap: config.auto_price_cap,
        });

        self.persist_market(
            store,
            &config,
            now,
            close,
            low,
            high,
            raw_low,
            raw_high,
            fill,
            bucket,
            event.allowed_price_min.is_some() || event.allowed_price_max.is_some(),
            finalized,
        );

        // The frame is the only source of truth for the book — except while a
        // fill is being reconciled, when a frame generated before our purchase
        // was applied must not be allowed to resurrect the stock we already
        // bought. The raw depth still goes to the deck and to the snapshot.
        let (effective_stock, reconciling) = {
            let runtime = self.runtime_for(&config.item_id, desired_qty);
            let effective =
                runtime.effective_stock(now, best.quantity, best.unit_price, event.total_count);
            (effective, runtime.reconcile.is_some())
        };

        let blocked = !settings.mode.plans();
        // The ceiling is derived from the tracked level. A target restored from
        // the market snapshot starts with a level this process has not observed
        // yet, so the planner must not lean on it until the level has folded in
        // a real print. `trusted` flips on the first bucket close, which is one
        // observation away.
        let mut plan_input = config.plan_input();
        plan_input.auto_level_stale = !auto_price.trusted;
        let plan = plan_order(
            plan_input,
            best.unit_price,
            Some(market_level),
            effective_stock as f64,
            blocked,
            Some(effective_target),
        );
        let hot = plan.action == Action::Buy;
        // While off, report the plan the engine *would* have made. The gate
        // above still short-circuits before any budget is spent, but the log
        // line and the `hot` flag stay honest instead of blaming "paused" for
        // a frame that was really too expensive.
        let observed = if blocked {
            plan_order(
                plan_input,
                best.unit_price,
                Some(market_level),
                effective_stock as f64,
                false,
                Some(effective_target),
            )
        } else {
            plan
        };

        // One line per live frame of a target: the numbers the planner saw and
        // what it decided. This is the noisiest debug line on purpose; it is
        // what makes "why did it not buy?" answerable after the fact.
        self.logger.debug_lazy("engine", || {
            let plan_label = match observed.action {
                Action::Buy => match observed.qty {
                    Some(qty) if observed.doubled.unwrap_or(false) => {
                        format!("buy ×{qty} (high stock ×2)")
                    }
                    Some(qty) => format!("buy ×{qty}"),
                    None => "buy".to_string(),
                },
                Action::Skip => format!("skip({})", observed.reason.unwrap_or("?")),
            };
            let fill_label = fill
                .map(|fill| format!("{:.6}×{}", fill.price, fill.filled))
                .unwrap_or_else(|| "none".to_string());
            format!(
                "{label} {:.6} RLT ×{} (total {}), eff ×{effective_stock}, fill {fill_label}, plan {plan_label}, mode {}, reconciling={reconciling}",
                best.unit_price,
                best.quantity,
                event
                    .total_count
                    .map_or_else(|| "?".to_string(), |total| total.to_string()),
                settings.mode.as_str()
            )
        });
        if observed.action == Action::Buy && !hot {
            self.logger.debug_lazy("engine", || {
                format!(
                    "{label} buy signal held back: mode {} does not plan orders",
                    settings.mode.as_str()
                )
            });
        }

        // A headless worker (no control socket connected) must not pay to build
        // a payload nobody reads; the wiring flips this off every frame.
        if self.broadcast_market {
            events.push(EngineEvent::Market(Box::new(MarketTick {
                item_id: config.item_id.clone(),
                label: label.clone(),
                price: best.unit_price,
                close,
                low,
                high,
                raw_low,
                raw_high,
                stock: best.quantity,
                effective_stock,
                reconciling,
                // `target_price` is the ceiling the decision actually used. The
                // stored fallback and the auto level are carried separately so
                // the deck can show both.
                target_price: effective_target,
                effective_target_price: effective_target,
                base_target_price: config.target_price,
                auto_price: config.auto_price,
                auto_price_discount_pct: config.auto_price_discount_pct,
                auto_price_cap: config.auto_price_cap,
                auto_level: auto_price.level,
                auto_pending: auto_price.pending,
                min_market_price: config.min_market_price,
                market_level: Some(market_level),
                at_market_floor,
                below_market_floor,
                desired_qty,
                allowed_price_min: allowed_min,
                allowed_price_max: allowed_max,
                allowed_at,
                trend: trend_json.clone(),
                fill,
                currency: currency.to_string(),
                item_type: item_type.clone(),
                bucket,
                hot: observed.action == Action::Buy,
                mode: settings.mode,
                at: now,
            })));
        }

        if observed.action == Action::Buy {
            self.runtime_for(&config.item_id, desired_qty)
                .last_in_range_at = now;
        }

        self.log_scan(
            &config,
            best.unit_price,
            effective_stock,
            &observed,
            now,
            effective_target,
            auto_price.level,
            market_level,
        );

        if !hot {
            return events;
        }
        events.extend(self.place_order(
            store,
            &config,
            &label,
            &item_type,
            effective_target,
            plan.qty.unwrap_or(1),
            plan.doubled.unwrap_or(false),
            best.price_raw,
            best.unit_price,
            Some(best.quantity),
            event.total_count,
            signal_at,
            handle_at,
            &event.cmd,
            raw.clone(),
            false,
        ));
        events
    }

    /// Writes the one-line market summary the deck reads.
    ///
    /// The line is change-driven: a frame that moves the best price or the
    /// best-level stock earns one, even when the other half of the pair stayed
    /// put. Tracking the reported pair matters because a qty-only frame that
    /// landed inside the heartbeat window used to be dropped silently, so the
    /// log could lag the (250 ms coalesced) market tick indefinitely. Bursts
    /// are flattened to one line per [`SCAN_LOG_MIN_INTERVAL_MS`]; nothing is
    /// emitted until the floor has passed, so the newest frame wins.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn log_scan(
        &mut self,
        config: &Target,
        price: f64,
        stock: i64,
        plan: &Plan,
        now: i64,
        target: f64,
        auto_level: Option<f64>,
        market_level: f64,
    ) {
        let current = ScanState::new(price, stock);
        let runtime = self.runtime_for(&config.item_id, config.desired_qty);
        let previous = runtime.scan_state;
        let since = now.saturating_sub(runtime.last_scan_at);
        let due = if previous != Some(current) {
            since >= SCAN_LOG_MIN_INTERVAL_MS
        } else {
            since >= SCAN_LOG_INTERVAL_MS
        };
        if !due {
            return;
        }
        runtime.last_scan_at = now;
        runtime.scan_state = Some(current);

        let label = label_for(Some(config), &config.item_id);
        let delta = previous.map_or_else(String::new, |previous| scan_delta(previous, current));
        // One short suffix whenever the ceiling is derived: it makes every
        // "why did it buy at that price?" question answerable from the log.
        let auto = auto_level.map_or_else(String::new, |level| {
            format!(
                " [auto level {level:.6}, -{}%]",
                config.auto_price_discount_pct
            )
        });
        // A configured market floor earns its own suffix, and crossing it is
        // the one line an operator must be able to find in the log later.
        let floor = match config.min_market_price.filter(|floor| *floor > 0.0) {
            Some(floor) if market_level < floor => {
                format!(" [BELOW MARKET FLOOR {floor:.6}, level {market_level:.6}]")
            }
            Some(floor) => format!(" [floor {floor:.6}, level {market_level:.6}]"),
            None => String::new(),
        };
        let message = if plan.action == Action::Buy {
            format!(
                "{label} {price:.6} RLT ×{stock}{delta} — IN RANGE (target {target:.6}){auto}{floor}"
            )
        } else if price <= target {
            // `plan.reason` is the real reason: callers pass the observed plan
            // (evaluated even while off), never the gated one.
            format!(
                "{label} {price:.6} RLT ×{stock}{delta} — IN RANGE, waiting ({}){auto}{floor}",
                plan.reason.unwrap_or("unknown")
            )
        } else {
            format!(
                "{label} {price:.6} RLT ×{stock}{delta} — above target {target:.6}{auto}{floor}"
            )
        };
        self.logger.info("scan", message);
    }
}

/// `[price +0.000010, stock -2]` for a line that moved; empty otherwise.
fn scan_delta(previous: ScanState, current: ScanState) -> String {
    let mut moved = Vec::new();
    if price_key(previous.price) != price_key(current.price) {
        moved.push(format!("price {:+.6}", current.price - previous.price));
    }
    if previous.stock != current.stock {
        moved.push(format!("stock {:+}", current.stock - previous.stock));
    }
    if moved.is_empty() {
        String::new()
    } else {
        format!(" [{}]", moved.join(", "))
    }
}
