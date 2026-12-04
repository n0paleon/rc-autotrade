/**
 * Page 01 — the cover and the short version of the whole guide.
 *
 * Plain data only: `**bold**` and `` `code` `` are interpreted by `RichText`,
 * and every array mirrors the same array in `id/ringkas.js`.
 */
export default {
  pages: {
    ringkas: {
      kicker: "BUSINESS MANUAL · REV 1.1",
      heroTitle: ["How this deck", "makes money."],
      heroLede:
        "The bot does not guess the market direction. It compares the cheapest ask against the ceiling you set, then chooses buy or skip. This manual explains the numbers behind that decision, not the buttons on screen.",
      badges: ["7 pages", "14 target fields", "1 calculator", "worked numbers"],
      startParameters: "Start with the price parameters",
      openCalculator: "Open the calculator",
      rules: [
        { title: "Rule 1", body: "Target price is **your idea of fair value**, not a sell target." },
        { title: "Rule 2", body: "The auto discount is a **buy trigger**, not a promised margin." },
        { title: "Rule 3", body: "Markup is **permission to pay more**, not a fixed cost." }
      ],
      heroNote:
        "The bot only executes the numbers you give it. If the ceiling makes sense, the results make more sense. The screenshots on the following pages show where those numbers live; they do not replace the explanation. Prices in this guide use a dot (0.012), matching the input fields. Worked examples use MOCK data, so your market numbers will differ.",
      checks: {
        kicker: "DECISION",
        title: "Check order before a buy",
        intro:
          "The bot stops at the first check that fails. That is why every skip reason is specific, and why fixing one field is often enough.",
        columns: ["Check", "Outcome", "What happens"],
        rows: [
          ["Trading mode off", "paused", "Stops before price and stock are read. No cooldown is spent."],
          ["Target is not armed", "inactive", "The target is skipped; market data keeps updating."],
          ["Market level < floor", "below-market-floor", "No new orders, even when the cheapest ask is very cheap."],
          ["Ask invalid or stock < 1", "invalid-price / no-stock", "The frame is skipped; there is nothing to buy."],
          ["Ask > ceiling + 1e-9", "price-above-target", "No amount of stock helps. Price stays the blocker."],
          [
            "Stock ≥ desiredQty",
            "buy",
            "Qty = desiredQty, or 2× desiredQty when stock ≥ highStockThreshold; then clamped to stock and 10,000."
          ],
          [
            "Stock < desiredQty",
            "partial / stock-below-minimum",
            "Buys all the stock when partial is on and stock ≥ min; otherwise skips."
          ]
        ]
      },
      profit: {
        kicker: "THE NUMBERS",
        title: "Booked profit is not cash",
        paragraphs: [
          "The bot records **(ceiling − buy price) × qty**. The ceiling is the reference you set, not the sale price. Until the item sells, that profit is still a claim against stock.",
          "Because the reference is the ceiling, raising the target also raises booked profit without making your buying any better. To judge a strategy, compare the buy price with the market level too."
        ],
        columns: ["Number", "Formula", "What it answers"],
        rows: [
          ["Booked profit", "(ceiling − buy price) × qty", "The gap to the fair value you set."],
          ["Economic margin", "(level − buy price) ÷ level", "How much cheaper you bought than the market."],
          ["Capital margin", "profit ÷ spend", "Return on the money that actually left."]
        ],
        formula: {
          name: "One worked fill",
          expression: "level 0.014 · target 0.012 · buy 0.011 · qty 50",
          note:
            "Booked profit is 0.05 RLT. Against the ceiling that is 8.3 %. Against the market level, you bought 21.4 % cheaper.",
          example:
            "Both percentages are true at once. Do not use the smaller one to call the strategy bad, or the larger one to call it great."
        },
        screenshotNote:
          "Numbered markers on the screenshots point at the row being discussed; the list under the image uses the same numbers. The **Full size** button opens a larger capture."
      },
      order: {
        kicker: "START",
        title: "Order of entry",
        items: [
          "**Item.** Pick an item with several sellers and frames often enough to test.",
          "**Ceiling.** Set targetPrice, or auto price with a discount and a cap.",
          "**Qty.** Pick a desiredQty that fits the book depth and your capital.",
          "**Brake.** Set minMarketPrice at the level that cancels your reason to buy.",
          "**Capital.** Work out max spend per fill, then keep a balance above it.",
          "**Test.** Run shadow for a few days. Change one number per run."
        ],
        note: {
          title: "One question before you arm",
          body:
            "If you cannot yet explain why this item is worth buying at that price, do not set a target. The bot cannot replace a reason that is not there yet."
        }
      }
    }
  },
  figures: {
    chain: {
      aria: "One market frame's decision chain",
      kicker: "ONE FRAME = ONE DECISION",
      note: "per target",
      steps: [
        { title: "TARGET", meta: "fair price + qty" },
        { title: "FRAME", meta: "cheapest listing" },
        { title: "PLAN", meta: "buy or skip" },
        { title: "GATES", meta: "capital + risk" },
        { title: "ORDER", meta: "totalPrice + markup" },
        { title: "FILL", meta: "actual buy price" }
      ]
    }
  },
  plates: {
    loot: {
      label: "PLATE 01 · LOOT LOG",
      alt:
        "Four loot-log rows from a MOCK session: time, item, quantity sent, stock ready at trigger, quantity got, unit, total, target, profit, and margin.",
      caption:
        "The last four loot-log rows. One row is one fill: unit × qty = total, while profit and margin are measured against the target in force when the order was sent. The market numbers here come from MOCK.",
      pins: {
        unit: {
          label: "UNIT",
          text:
            "Average price actually paid per unit. Markup can push this number a little above the ask that triggered the order."
        },
        target: {
          label: "TARGET",
          text:
            "The ceiling used when the order frame was evaluated. Profit and margin on this row are calculated from this number, not from the sale price."
        },
        profit: {
          label: "PROFIT",
          text:
            "(target − unit) × qty. This is the value persisted as all-time profit on the target card."
        },
        margin: {
          label: "MARGIN",
          text:
            "(target − unit) ÷ target. Margin against the ceiling, not against the market level; the two percentages answer different questions."
        }
      }
    }
  }
};
