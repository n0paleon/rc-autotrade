//! Raw per-frame market observation kept for offline replay.

/// One handled market frame for a target.
///
/// The minute series answers "what was the close", not "how long did the bait
/// listing survive" or "how far apart were the frames". Those are exactly the
/// questions a sub-minute bucket/dwell needs, so a short retention window of
/// full-resolution ticks is captured and replayed offline. The row also carries
/// the target config of that moment: a replay must not apply today's settings to
/// a week of history the operator edited.
#[derive(Debug, Clone, PartialEq)]
pub struct PriceTick {
    pub item_id: String,
    /// Engine clock when the frame was handled, in epoch milliseconds.
    pub at: i64,
    /// Best ask in RLT after the frame's own ladder was applied.
    pub price: f64,
    /// Quantity available on that best level as upstream reported it.
    pub stock: i64,
    /// Whole-book `totalCount` when the frame carried one.
    pub total_count: Option<i64>,
    /// Whether the engine could act on a cheap price at this moment (mode
    /// plans, no order in flight, no backoff, not reconciling). The auto-price
    /// regime rule depends on this, so a replay must see it too.
    pub healthy: bool,
    /// The target configuration as it stood on this frame.
    pub base_target: f64,
    pub auto_price: bool,
    pub discount_pct: f64,
    pub cap: Option<f64>,
}
