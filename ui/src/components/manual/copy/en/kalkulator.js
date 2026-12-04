/**
 * Page 07 — the calculator page, the interactive lab's chrome, reason copy,
 * and the decision-trace wording. `lib/manual.js` returns trace keys and
 * pre-formatted values; this bundle turns them into sentences.
 */
export default {
  pages: {
    kalkulator: {
      title: "Calculator and diagnosis",
      lede:
        "Fill in numbers as you would a target. The verdict and decision trace show where a frame stops — without contacting the worker.",
      thesis:
        "Change one variable, look at the decision and its capital, then match the symptom in the diagnosis table. Do not change three numbers at once; you will not know which one worked.",
      labBlock: { kicker: "TRY IT", title: "Test one frame" },
      diagnosis: {
        kicker: "DIAGNOSIS",
        title: "When the result does not fit",
        columns: ["Symptom", "Most likely cause", "What to change"],
        rows: [
          [
            "Never gets a fill",
            "Target too low, discount too large, floor too high, or the item too thin.",
            "Lower the target 5–10 %, lower the discount 5–10 points, or lower the floor. One at a time."
          ],
          [
            "Fills often but at bad prices",
            "Target too high, discount too small, cap too loose, or markup too large.",
            "Lower the target, raise the discount, tighten the cap, or set markup back to 0."
          ],
          [
            "Many small partials",
            "desiredQty far above the book depth, min too low, partial on.",
            "Lower desired or raise min. Turn partial off if you only want big lots."
          ],
          [
            "Negative profit even though you buy below target",
            "Markup makes the fill more expensive, or the reference target is too high.",
            "Lower the markup, audit unit price vs target, then lower the target if needed."
          ],
          ["Doubling keeps happening", "highStockThreshold too low.", "Raise the threshold or set it to 1,000,000."],
          [
            "Buying stops while prices are cheap",
            "Floor too high, or the auto level only drops after 60 seconds.",
            "Lower the floor if the valuation still holds; understand the regime delay."
          ]
        ],
        prose:
          "Collect at least 20–30 fills or two weeks of data before drawing a conclusion. One fill can be lucky or unlucky by chance."
      },
      liveChecklist: {
        kicker: "CHECKLIST",
        title: "Before you switch to live",
        items: [
          "You can explain the item's fair price and the reason behind it.",
          "Ceiling, discount, and qty have been tested in shadow for at least a few days.",
          "Cap and floor are set when auto price is on.",
          "Max spend per fill is still inside capital you are ready to lose.",
          "Markup starts at 0 or small, not large right away.",
          "You know how to stop: mode off, and you will actually use it if needed."
        ]
      },
      finalNote: {
        title: "Final note",
        body:
          "The bot only executes the numbers you give it. If you cannot yet explain why this item is worth buying at a given price, do not set a target yet."
      }
    }
  },
  lab: {
    kicker: "CALCULATOR",
    title: "Decision calculator",
    intro: "Change numbers to see the decision and the capital before a real order exists.",
    mode: {
      legend: "Trading mode",
      groupAria: "Trading mode",
      options: {
        off: { label: "OFF", hint: "does not evaluate" },
        shadow: { label: "SHADOW", hint: "logs only" },
        live: { label: "LIVE", hint: "sends orders" }
      },
      hints: {
        off: "OFF: plan_order stops before price and stock are read.",
        shadow: "SHADOW: the decision is logged, no order is sent, the budget is still spent.",
        live: "LIVE: the order is really sent (needs a Rollercoin session)."
      }
    },
    fields: {
      targetPrice: { label: "Target price (RLT)", hint: "Manual ceiling. Fallback while auto has no level." },
      unitPrice: { label: "Cheapest ask (RLT)", hint: "Price of the cheapest listing in this frame." },
      desiredQty: { label: "Desired qty", hint: "" },
      available: { label: "Stock at the level", hint: "Stock on the cheapest listing, not the whole book." },
      highStockThreshold: { label: "High stock threshold", hint: "" },
      minAcceptableQty: { label: "Min acceptable qty", hint: "" },
      level: { label: "Market level (RLT)", hint: "Level tracked by the worker. Used by auto price and the floor." },
      markupPct: { label: "Total price markup (%)", hint: "A runtime setting, not a target field." },
      discount: { label: "Discount %", hint: "" },
      maxCeiling: { label: "Max ceiling (RLT)", placeholder: "No cap" },
      floor: {
        label: "Min market price / floor (RLT)",
        placeholder: "No floor",
        hint: "Buys stop only when level < floor. Exactly at the floor is still allowed."
      }
    },
    toggles: {
      arm: { title: "Arm target", hint: "Turn off to see the inactive reason." },
      auto: { title: "Auto target price", hint: "Ceiling = level × (1 - discount / 100), bounded by the cap." },
      partial: { title: "Allow partial order", hint: "Buy whatever stock remains when it is above the minimum." }
    },
    presets: {
      label: "Quick scenarios",
      reset: "Reset",
      items: {
        normal: { label: "Normal buy", note: "Price below target, stock enough for the desired qty." },
        double: { label: "Stock pile-up", note: "Stock crosses the high stock threshold. The quantity doubles." },
        partial: { label: "Partial buy", note: "Stock below desired qty but still above the minimum." },
        "too-small": { label: "Stock too small", note: "Stock below minAcceptableQty. The signal is skipped." },
        "too-expensive": { label: "Price too high", note: "The cheapest ask is above the ceiling. No purchase." },
        "at-target": { label: "Exactly at target", note: "A price exactly at the fixed ceiling passes. Stock triggers doubling." }
      }
    },
    verdict: {
      buy: "BUY",
      skip: "SKIP",
      noOrder: "No order",
      unitOne: "unit",
      unitMany: "units",
      doubled: "doubled qty",
      buySub: "{qty} {units} · {notional} RLT",
      buySubDoubled: "{qty} {units} · {doubled} · {notional} RLT",
      shadow: "SHADOW · NOT SENT",
      live: "LIVE · GATES APPLY",
      off: "OFF"
    },
    metrics: {
      ceiling: "Effective ceiling",
      ceilingAuto: "auto / fallback",
      ceilingManual: "targetPrice",
      qty: "Qty",
      qtyDoubled: "2 × desired",
      qtyNormal: "desired / partial",
      notional: "Notional",
      notionalSub: "ask × qty",
      total: "Total price + markup",
      markupSub: "markup {pct}%",
      profit: "Estimated profit",
      profitSub: "(ceiling − ask) × qty",
      margin: "Margin (loot)",
      marginSub: "profit ÷ (target × qty)"
    },
    priceCompare: {
      ask: "Cheapest ask",
      ceiling: "Effective ceiling",
      caption: "The gold line marks the ceiling. While the ask bar stops to the left of the line, the bot may buy.",
      over: "This bar crosses the line: skip."
    },
    notes: {
      auto: "Auto",
      autoInactive: "Off: ceiling = targetPrice.",
      autoPending: "No usable level yet. The ceiling uses the targetPrice fallback.",
      autoFormula: "Level {level} × (1 - {discount}%) → {derived}{cap} = {ceiling}.",
      autoCap: ", cap {cap}",
      floor: "Floor",
      floorNone: "Not set.",
      floorBelow: "Level is below the floor. Buying stops before the price is read.",
      floorAt: "Level is exactly at the floor. Buying is still allowed.",
      floorClear: "Level is above the floor. The guard is inactive.",
      maxSpend: "Max spend / fill",
      maxSpendNote:
        "{amount} RLT. The maths is ceiling × desired × 2 × (1 + markup / 100). An estimate, not a balance check."
    },
    missions: {
      label: "Try this",
      askAbove: "Ask above the ceiling",
      stockBelowMin: "Stock < minimum",
      doubleClamp: "Doubling then clamp",
      capHolds: "Cap holds the ceiling",
      floorBlocks: "Floor blocks",
      markup50: "Markup 50%"
    },
    disclaimer: {
      title: "This calculator does not send orders",
      body:
        "LIVE mode in the calculator still never touches the worker. The profit numbers above are estimates using the current ceiling. The profit the worker records uses the ceiling at the moment the order was triggered and the quantity actually filled."
    }
  },
  reasons: {
    paused: {
      title: "Mode OFF",
      text: "Trading is off. Nothing is evaluated and no cooldown budget is spent."
    },
    inactive: {
      title: "Target is not armed",
      text: "The target is stored, but its arm switch is off."
    },
    "below-market-floor": {
      title: "Below the market floor",
      text: "The tracked market level fell below minMarketPrice, so new buys stop."
    },
    "invalid-price": {
      title: "Invalid price",
      text: "The cheapest listing has no usable price (blank, zero, or not a number)."
    },
    "no-stock": {
      title: "No stock",
      text: "The cheapest level holds less than one unit."
    },
    "price-above-target": {
      title: "Above the ceiling",
      text: "The cheapest unit price is more than 1e-9 above the effective ceiling."
    },
    "stock-below-minimum": {
      title: "Stock below the minimum",
      text: "Stock is below desiredQty with partial off, or stock is below minAcceptableQty."
    }
  },
  trace: {
    headKicker: "DECISION TRACE",
    headNote: "The check order matches plan_order(). Checks after the stop point do not run.",
    modeFail: "Trading mode OFF",
    modePass: "The mode allows planning",
    activeFail: "Target is not armed",
    activePass: "Target is armed",
    floorFail: "Market level is below the floor",
    floorPass: "Market floor is clear",
    floorNa: "No market floor",
    priceFail: "The price cannot be used",
    pricePass: "The price is a positive number",
    stockFail: "The level has no stock",
    stockPass: "The level has at least one unit",
    ceilingFail: "Ask is above the ceiling",
    ceilingPass: "Ask is at or below the ceiling",
    ceilingPassDetail: "{ask} ≤ {ceiling} RLT",
    quantityDoubled: "Stock is piled up: base qty doubled",
    quantityNormal: "Normal qty",
    quantityDoubledDetail: "stock {stock} ≥ high-stock {high} → {qty}",
    quantityNormalDetail: "stock {stock} ≥ desired {desired} → {qty}",
    quantityPartial: "Partial order",
    quantityPartialDetail: "stock {stock} < desired {desired}, partial allowed → {qty}",
    quantityFail: "Stock is below desired and partial is off, or below the minimum",
    clampPass: "Qty is clamped",
    clampPassDetail: "{requested} → {final} (stock {stock}, max {max})"
  }
};
