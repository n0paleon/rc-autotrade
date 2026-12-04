/**
 * Page 04 — order sizing, the stock ruler, and the qty form plate.
 */
export default {
  pages: {
    qty: {
      title: "Qty and capital",
      lede:
        "Four fields decide the size of an order. One derived number decides the worst-case capital you must keep ready.",
      thesis:
        "Raise desiredQty for fatter orders, raise highStockThreshold to double less often, and raise minAcceptableQty to refuse small partials. Final qty is always clamped to the stock that really exists.",
      quick: {
        caption: "Quick read: one number, one consequence",
        columns: ["If you…", "What changes"],
        rows: [
          ["Raise desiredQty", "Capital per order rises; partials happen more often when the book is not that deep."],
          ["Raise highStockThreshold", "The 2× qty path triggers less often; exposure is smaller."],
          ["Raise minAcceptableQty", "Small partials are refused; orders are tidier but fills are fewer."],
          ["Turn off allowPartialOrder", "Full lots only; every stock < desired is skipped."]
        ]
      },
      form: {
        kicker: "IN THE TARGET EDIT FORM",
        title: "Four order-size numbers in the form"
      },
      scenarios: {
        kicker: "SCENARIO",
        title: "When this happens, what is the qty",
        columns: ["Situation", "Qty", "Note"],
        rows: [
          ["Stock ≥ desired, stock < high", "desired", "Normal order."],
          [
            "Stock ≥ high",
            "2 × desired, then clamped to stock",
            "Example: threshold 60, stock 70 → ask 100, get 70."
          ],
          [
            "Stock < desired, partial on, stock ≥ min",
            "all the stock",
            "Not a minimum amount. Stock 12 with min 10 still buys 12."
          ],
          ["Stock < min or partial off", "skip", "Reason `stock-below-minimum`."],
          ["desired 6,000 with doubling on", "10,000", "Hard clamp, not 12,000."],
          [
            "Balance < max spend per fill",
            "still attempted",
            "The bot does not check the balance. The marketplace may reject and the target backs off."
          ]
        ]
      }
    }
  },
  params: {
    desiredQty: {
      meta: "required · 1–10,000",
      summary: "Base qty per order. Not a daily target, total spend, or balance limit.",
      effects: {
        up: {
          label: "Up",
          text:
            "Capital per order rises and orders get fatter. Partial risk rises too when the book is not that deep."
        },
        down: {
          label: "Down",
          text:
            "Orders are smaller and easier to fill fully, but you need more orders to build up stock."
        }
      },
      why: [
        "If stock ≥ desired, the bot asks for desired. If stock is below, a partial takes all the stock, not desired.",
        "Final qty is always clamped to the stock present and 10,000. The 10,000 limit is a hard clamp that stops one typo from requesting an extreme number of units.",
        "This number does not cap daily spend. Every signal can become a new order while the gates allow it."
      ],
      example: "desired 50 · stock 60 → buy 50.",
    },
    highStockThreshold: {
      meta: "required · ≥ desiredQty · max 1,000,000",
      summary: "The stock threshold that triggers double qty.",
      effects: {
        up: {
          label: "Up",
          text:
            "Doubling is rare. Exposure is smaller, but a thick book may be missed."
        },
        down: {
          label: "Down",
          text:
            "Doubling happens more often, so one signal can use twice the capital. Make sure you are ready."
        }
      },
      why: [
        "The trigger is stock ≥ threshold. Not 2 × threshold and not 2 × stock.",
        "Qty is still clamped to stock and 10,000. Example: threshold 60, stock 70 → ask for 100, get 70.",
        "Threshold = desired turns doubling on every time a normal order could run.",
        "If you do not want doubling, set 1,000,000. That upper bound exists to switch the feature off."
      ],
      example: "desired 50 · high 100 · stock 120 → buy 100.",
    },
    minAcceptableQty: {
      meta: "required · 1–desiredQty",
      summary: "The lower bound for buying the remaining stock as a partial.",
      effects: {
        up: {
          label: "Up",
          text: "Small partials are skipped. Orders are tidier, but fills are fewer."
        },
        down: {
          label: "Down",
          text:
            "More small partials. Stock builds up faster, but cooldown and rate slots drain fast."
        }
      },
      why: [
        "Only evaluated when stock < desiredQty.",
        "If it passes, the bot buys all the stock present, not a minimum amount.",
        "Setting it to desiredQty is the same as turning partial off without touching allowPartialOrder."
      ],
      example: "min 10 · stock 12 · desired 50 → buy 12.",
    },
    allowPartialOrder: {
      meta: "optional · default true",
      whyTitle: "Why the default is this",
      summary: "Permission to buy below desiredQty.",
      effects: {
        on: {
          label: "On",
          text: "Can buy the remaining stock above min. More fills, but more small orders."
        },
        off: {
          label: "Off",
          text: "Full lots only. Tidier, but fewer fills and minAcceptableQty goes unused."
        }
      },
      why: [
        "When false, any stock < desired skips immediately, whatever minAcceptableQty says.",
        "A partial still uses one cooldown slot and one rate slot. Ten small partials can eat the allowance of one large fill.",
        "Default true because the cheapest stock is often thinner than desired."
      ],
      example: "desired 50 · stock 40 · partial on → buy 40; partial off → skip.",
    },
    maxSpendPerFill: {
      meta: "derived · not stored · not sent",
      summary: "Worst-case capital per fill: effective ceiling × desired × 2 × (1 + markup/100).",
      effects: {
        up: {
          label: "Up",
          text:
            "The balance you must keep ready rises. It happens when the ceiling, desired, or markup rises."
        },
        down: {
          label: "Down",
          text:
            "Capital per fill is smaller, but fills may happen more often if qty shrinks too."
        }
      },
      why: [
        "The factor 2 is always included, even when doubling is not active today. This is the worst case, not the average.",
        "This is not a limit the bot enforces. The worker does not check the balance before ordering.",
        "If the balance is short, the marketplace may reject the order and the target goes into backoff."
      ],
      example: "ceiling 0.012 · desired 50 · markup 10 % → 1.32 RLT.",
      saran: "Keep a balance above this number, not exactly at it.",
    }
  },
  figures: {
    stockRuler: {
      zones: { skip: "skip", partial: "partial", normal: "normal qty", double: "double" },
      marks: { min: "min", desired: "desired", high: "high", stock: "stock" },
      legend: [
        "0-4 · stock < min → skip",
        "5-49 · stock < desired → partial buy (all stock)",
        "50-99 · qty = desired",
        "100+ · qty = 2 × desired, then clamped to stock"
      ],
      caption:
        "desired 50, high 100, min 5, market stock 120. Stock 120 means qty 100. With stock 70, the request is still 100 but clamps to 70."
    }
  },
  plates: {
    formQty: {
      label: "PLATE 04 · QTY FIELDS",
      alt:
        "Crop of the Edit target form: Desired qty, High stock threshold, Min acceptable qty fields and the Max spend per fill readout.",
      caption:
        "The four order-size numbers in the same form. MAX SPEND PER FILL is not an input: it follows effective ceiling × 2 × desiredQty × (1 + markup / 100).",
      pins: {
        desired: {
          label: "DESIRED QTY",
          text:
            "The normal order size. When stock reaches this number, qty = desiredQty; if the book is thinner, qty is clamped to stock."
        },
        high: {
          label: "HIGH STOCK THRESHOLD",
          text:
            "When stock reaches this number, the order asks for 2 × desiredQty and is then clamped to stock. Raise it to double less often."
        },
        min: {
          label: "MIN ACCEPTABLE QTY",
          text:
            "Partials below this number are skipped. Stock 4 with min 5 is not bought, even with partial on."
        },
        maxSpend: {
          label: "MAX SPEND PER FILL",
          text:
            "Worst-case capital for one fill: effective ceiling × 2 × desiredQty × (1 + markup / 100). Keep a balance above this number, not above target × desiredQty."
        }
      }
    }
  }
};
