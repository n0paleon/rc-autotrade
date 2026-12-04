/**
 * Page 02 — the five price fields, their parameter cards, and the price form plate.
 */
export default {
  pages: {
    harga: {
      title: "Price parameters",
      lede:
        "Five fields decide what price you may pay, how deep you wait, and when to stop. This is the part that decides profit or loss most.",
      thesis:
        "Raise the target to buy more often, raise the discount to buy cheaper, set a cap to bound the ceiling when the level rises, and set a floor to stop when the level falls. When unsure, change one number first.",
      quick: {
        caption: "Quick read: one number, one consequence",
        columns: ["If you…", "What changes"],
        rows: [
          [
            "Raise targetPrice",
            "Fills happen more often; margin per fill gets thin; booked profit rises because the reference rises too."
          ],
          ["Raise the auto discount", "A deeper ceiling; fills happen less often; the gap to the level gets wider."],
          ["Loosen autoPriceCap", "The ceiling may rise with a level spike; the risk of overpaying rises."],
          ["Raise minMarketPrice", "New orders stop earlier; safer in a downtrend, fewer crash entries."]
        ]
      },
      form: {
        kicker: "IN THE TARGET EDIT FORM",
        title: "Where the price numbers live"
      },
      scenarios: {
        kicker: "SCENARIO",
        title: "When this happens, what is the effect",
        columns: ["Situation", "What happens", "What to change"],
        rows: [
          [
            "Cheapest ask above the ceiling",
            "Skip, even with 500 units in stock. Price stays the blocker.",
            "Lower the target or raise the discount."
          ],
          [
            "Ask exactly at the ceiling",
            "Buy. Booked profit is 0, but you did buy at your fair limit.",
            "Nothing; 0 is not a loss."
          ],
          [
            "Target raised 10 %",
            "Fills more often, profit per fill lower, booked profit higher because the reference rises.",
            "Re-value the fair price; do not judge by booked profit."
          ],
          [
            "Discount raised 20 % → 40 %",
            "The ceiling drops from 80 % to 60 % of the level. Fills less often, but the edge against the level is larger.",
            "Move 5–10 points, then watch the signal in shadow."
          ],
          [
            "Cap set below the formula result",
            "Ceiling = cap. The level may rise; the price you will pay stays put.",
            "Set the cap at the highest fair price."
          ],
          [
            "Floor above the market level",
            "All new orders stop, even when the cheapest ask is very cheap.",
            "Lower the floor if the valuation still holds."
          ],
          [
            "Auto on but no level yet",
            "The ceiling falls back to targetPrice.",
            "Leave it; the level forms after the first frame."
          ],
          [
            "Crash while the engine is busy",
            "The level does not drop for 60 seconds. The ask is still a buy signal, but execution waits for the engine to act.",
            "Understand the regime delay; this is not a fault."
          ]
        ]
      },
      mistakes: {
        title: "The three most expensive mistakes",
        items: [
          "**Target above the market level.** The bot buys at a normal price and records “profit” because the reference is high too.",
          "**Discount too small.** Auto price is on, but the ceiling practically touches the level. There is no edge.",
          "**No floor.** The bot keeps buying while the market falls, because every cheap ask looks like an opportunity."
        ]
      }
    }
  },
  params: {
    targetPrice: {
      meta: "required · > 0 · ≤ 1,000,000 RLT · max 6 decimals",
      summary: "The highest price you may pay per unit, and the reference for booked profit.",
      effects: {
        up: {
          label: "Up",
          text:
            "The bot buys more often, but entries are higher and margin per fill thinner. Booked profit rises because the reference rises, so it is not necessarily real profit."
        },
        down: {
          label: "Down",
          text:
            "Fills happen less often, margin per fill is fatter. If too low, the ask never reaches the ceiling."
        }
      },
      why: [
        "6 decimals is the marketplace price precision. Finer numbers are rejected by validation.",
        "The 1,000,000 RLT limit is a typo guard, not a recommendation of fair value.",
        "The ceiling is checked against the cheapest ask only. A cheap listing deeper in the book cannot save a frame.",
        "An ask exactly at the ceiling still passes; the tolerance is 1e-9, not rounding."
      ],
      example: "target 0.012 · ask 0.0115 · qty 50 → spend 0.575 RLT, booked profit 0.025 RLT.",
    },
    autoPrice: {
      meta: "optional · off by default",
      whyTitle: "Why the default is this",
      summary: "Replaces the fixed ceiling with level × (1 − discount / 100), bounded by the cap.",
      effects: {
        on: {
          label: "On",
          text:
            "The ceiling follows the tracked level. Good when the level moves and you do not want to edit the target by hand. Without a cap, a rising level means a rising ceiling."
        },
        off: {
          label: "Off",
          text:
            "The ceiling stays at targetPrice. Easier to audit and it is not swayed by market swings, but the target goes stale as the level moves."
        }
      },
      why: [
        "targetPrice stays required because it is the fallback until the first level is formed.",
        "The level used is not the raw ask: it must pass a 5-second dwell, a 15-second median, then a 20-second EMA.",
        "When on, the ask is compared with the derived ceiling, not with targetPrice.",
        "Off by default so old targets keep their behaviour; turning it on must be a deliberate decision."
      ],
      example: "level 0.200 · discount 40 % → ceiling 0.120 RLT.",
      link: "See how the level is chosen",
    },
    autoPriceDiscountPct: {
      meta: "required when auto is on · 0–90 % · max 2 decimals · default 40",
      summary: "How far below the level the bot waits.",
      effects: {
        up: {
          label: "Up",
          text:
            "A deeper ceiling. Fills happen less often, but entries are usually better. Above 55 % the chance is already thin."
        },
        down: {
          label: "Down",
          text:
            "The ceiling approaches the level. Fills happen more often, margins are thin, and you often buy at a normal market price."
        }
      },
      why: [
        "0 % means you may buy exactly at the level. 90 % leaves 10 % of the level, so the ceiling never reaches zero.",
        "The 40 % default is only a starting point. The right number follows the item's normal correction, not a round number.",
        "The discount is a trigger, not a promised margin. A fill exactly at the ceiling books 0 profit."
      ],
      example: "level 0.014 · discount 20 % → ceiling 0.0112 RLT.",
    },
    autoPriceCap: {
      meta: "optional · > 0 · 0 or blank = no cap",
      summary: "A hard limit the ceiling may not cross when the level spikes.",
      effects: {
        up: {
          label: "Up",
          text:
            "The ceiling may rise higher. Fills are easier, but the risk of overpaying rises with it."
        },
        down: {
          label: "Down",
          text:
            "A tighter spending limit. The bot may stop buying even when the discount against the level looks large."
        }
      },
      why: [
        "The formula is ceiling = min(level × (1 − discount / 100), cap). The cap can only lower the ceiling.",
        "Set the cap at a price you still consider fair, not at today's market price.",
        "0 or blank means no cap. That is valid, but the level then sets the upper bound."
      ],
      example: "level 0.200 · discount 40 % → 0.120; cap 0.100 → ceiling 0.100.",
    },
    minMarketPrice: {
      meta: "optional · > 0 · 0 or blank = no floor",
      summary: "The lowest market level you are still willing to buy; the brake for a falling market.",
      effects: {
        up: {
          label: "Up",
          text:
            "The bot stops early when the market falls. Safer against a falling knife, but you miss deep crashes."
        },
        down: {
          label: "Down",
          text:
            "The bot only stops after the market has fallen far. You may keep buying in a downtrend."
        }
      },
      why: [
        "The comparison uses the tracked market level: the auto level when auto is on, the minute close when not. A cheap one-off listing does not trigger the floor.",
        "Buys stop only when level < floor. A level exactly at the floor is still allowed.",
        "The floor is not a stop loss: it does not sell stock, cancel orders, or do anything but hold back new orders."
      ],
      example: "floor 0.008 · level 0.0079 → skip; level 0.008 → still allowed.",
    }
  },
  plates: {
    formPrice: {
      label: "PLATE 02 · PRICE FORM",
      alt:
        "Crop of the Edit target form: the Live market box with market price, min price and max price; the Target price field holding 0.014; the Min market price field holding 0.008.",
      caption:
        "The Edit target form with a MOCK session. Live market is only feed context; the two fields below it change the decision. The auto discount and cap live in the same form, a few rows down.",
      pins: {
        liveMarket: {
          label: "LIVE MARKET",
          text:
            "The cheapest ask and the price band the marketplace allows. Not an input: use these numbers to judge whether targetPrice and floor still make sense."
        },
        targetPrice: {
          label: "TARGET PRICE (RLT)",
          text:
            "The highest price allowed per unit. Listings above this number are skipped, no matter how much stock they hold."
        },
        minMarketPrice: {
          label: "MIN MARKET PRICE (RLT)",
          text:
            "The floor. New orders stop when the recorded market level drops below this number. Blank or 0 means no floor."
        }
      }
    }
  }
};
