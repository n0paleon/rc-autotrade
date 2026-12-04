/**
 * Page 06 — runtime config (mode, pacing, markup) and the config panel plate.
 */
export default {
  pages: {
    config: {
      title: "Config and markup",
      lede:
        "Config decides how fast the bot moves and how far it may overpay. The targets still decide what gets bought.",
      thesis:
        "Off stops at no cost, shadow trains on the same rhythm as live, and markup only loosens the total purchase limit; it changes neither qty nor the decision.",
      panel: {
        kicker: "IN THE PANEL",
        title: "Four pacing controls in the CONFIG panel"
      },
      modes: {
        kicker: "MODE",
        title: "The mode decides what may happen",
        columns: ["Mode", "Evaluates?", "Uses cooldown?", "Sends orders?", "Note"],
        rows: [
          ["off", "No", "No", "No", "Stops before price and stock are read. Cheapest and safest."],
          ["shadow", "Yes", "Yes", "No", "The training rhythm matches live so the test results do not lie."],
          [
            "live",
            "Yes",
            "Yes",
            "Yes",
            "Needs a valid Rollercoin session. This is the only mode that spends RLT."
          ]
        ],
        note: {
          title: "Defaults and restore",
          body:
            "A new database starts in shadow. A backup does not carry the mode, so a restored worker always starts in shadow and must be armed again."
        }
      },
      pacing: {
        kicker: "PACING",
        title: "Two brakes working together",
        formula: {
          name: "Effective order rate",
          expression: "effectiveSpacing = max(delayPerOrder, 60,000 / maxOrdersPerMinute)",
          note:
            "Delay is the minimum gap after one order. Max orders caps the number of slots in a 60-second window. The tighter limit sets the average rate.",
          example:
            "Delay `200` ms and a limit of `60` per minute → an average of `1` order/second. Short bursts are still possible until the 60-second slots run out."
        },
        paragraphs: [
          "Delay accepts 50–60,000 ms, and max orders accepts 1–600 per minute. The 50 ms lower bound keeps the bot from flooding upstream; the upper bound keeps one mistyped setting from silencing the worker forever.",
          "Cooldown and rate are global, not per target. If ten targets signal in the same minute, they compete for the same slots."
        ],
        columns: ["Style", "Delay", "Max per minute", "Markup", "When to use"],
        rows: [
          ["Learning", "500 ms", "30", "0 %", "One target, small qty, shadow mode."],
          ["Normal", "200 ms", "60", "0–5 %", "Once shadow fills make sense and you are ready to watch."],
          ["Aggressive", "50 ms", "150", "0–5 %, max 10 %", "A very liquid item, and you understand the risk."]
        ]
      },
      markup: {
        kicker: "TOTAL PRICE",
        title: "Markup: room for a full fill, at a price",
        formula: {
          name: "Total purchase limit",
          expression: "totalPrice = roundMicro(buyPrice × qty × (1 + markup / 100))",
          note:
            "Markup only raises the total limit the marketplace may spend. Plan, qty, and ceiling do not change.",
          example:
            "A total of `1.000000` RLT with a `10 %` markup is sent as a `1.100000` RLT limit."
        },
        paragraphs: [
          "Without markup, the request is sent for exactly price × qty. If the book moves a little between frame and purchase, the order may fill partially. Markup gives the order room to fill fully.",
          "The trap: the marketplace may take remaining units from a higher level while the total stays under the markup limit. The average unit price can pass the ask that triggered the order, and even pass the target."
        ],
        columns: ["Markup", "Effect", "Good for"],
        rows: [
          [
            "0 %",
            "Exact request. A full fill is harder when the book is thin or moving fast.",
            "Learning, thin items, and strict audits."
          ],
          ["0–5 %", "A little room to fill; the maximum overpay stays small.", "Liquid items with small qty."],
          ["5–10 %", "Easier fills, but the unit price can rise quite far.", "Very liquid items you keep watching."],
          ["Above 10 %", "Permission to pay far above the plan.", "Only when you understand the risk well."]
        ],
        note: {
          title: "Why the default is 0 %",
          body:
            "An upgrade must not quietly raise the payment limit of every order. Markup is opt-in; a value of 0 makes the payload identical to the request before this feature existed. The range is 0–100 % with at most two decimals, so one typo does not become a tenfold overpay."
        }
      }
    }
  },
  plates: {
    config: {
      label: "PLATE 06 · CONFIG PANEL",
      alt:
        "Runtime config panel with order cooldown 200 ms, max orders 60 per minute, total price markup 10 %, a save button, and a trading mode menu reading SHADOW.",
      caption:
        "The CONFIG panel with a MOCK session in shadow mode. The numbers on screen are examples for this article: a new worker always starts in shadow, and a backup restore does not carry the mode either.",
      pins: {
        cooldown: {
          label: "ORDER COOLDOWN",
          text:
            "The minimum gap after one order, 50–60,000 ms. The first brake is time, not count."
        },
        maxOrders: {
          label: "MAX ORDERS / MIN",
          text:
            "The cap on orders in a 60-second window, 1–600. The second brake is rate; whichever is tighter applies."
        },
        markup: {
          label: "TOTAL PRICE MARKUP (%)",
          text:
            "Only loosens the totalPrice limit so a fill is more likely to complete. Plan, qty, and ceiling do not change; the preview under the field shows the result."
        },
        mode: {
          label: "TRADING MODE",
          text:
            "Off stops at no cost, shadow evaluates without sending orders, live spends RLT. This is a global switch, not per target."
        }
      }
    }
  }
};
