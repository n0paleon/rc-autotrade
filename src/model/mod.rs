//! Wire and storage types.
//!
//! Every struct serializes with `camelCase` so the Rust worker can serve the
//! existing React deck without a translation layer.

mod activity;
mod market;
mod orders;
mod settings;
mod stats;
mod target;
mod tick;

#[cfg(test)]
mod tests;

pub use activity::{
    CatalogItem, ItemActivityReport, ItemActivityRow, ItemEventPoint, ItemTypeTotal,
};
pub use market::{MarketSnapshot, PriceBand, PricePoint, PriceSeriesPoint};
pub use orders::{OrderEntry, Product, ProductView, ReportTotals, ReportView};
pub use settings::Settings;
pub use stats::{Session, Stats};
pub use target::{Mode, Target};
pub use tick::PriceTick;

fn default_item_type() -> String {
    "mutation_component".to_string()
}

fn default_true() -> bool {
    true
}

fn default_auto_discount() -> f64 {
    crate::constants::AUTO_PRICE_DEFAULT_DISCOUNT_PCT
}
