/**
 * Target parameters, written as a decision sheet.
 *
 * This module is the stable skeleton only: ids, names, badges, effect
 * direction, and the worked example each card can load into the calculator.
 * Every sentence lives in the copy bundle (`copy/en/harga.js` etc.), so the
 * same card renders in English or Indonesian without duplicating layout.
 *
 * Each field answers three things: what it does, what changes when the number
 * goes up or down, and why its limit or default is what it is. `lab` is the
 * example frame that opens in the calculator to show the effect.
 */
export const PRICE_PARAMS = [
  {
    id: "targetPrice",
    name: "targetPrice",
    tags: ["price", "required"],
    effects: [
      { key: "up", direction: "up" },
      { key: "down", direction: "down" }
    ],
    lab: { autoPrice: false, targetPrice: 0.012, unitPrice: 0.0115, available: 60 }
  },
  {
    id: "autoPrice",
    name: "autoPrice",
    tags: ["price", "automatic"],
    effects: [
      { key: "on", direction: "on" },
      { key: "off", direction: "off" }
    ],
    link: { page: "auto" },
    lab: { autoPrice: true, targetPrice: 0.2, level: 0.2, autoPriceDiscountPct: 40, unitPrice: 0.12, available: 60 }
  },
  {
    id: "autoPriceDiscountPct",
    name: "autoPriceDiscountPct",
    tags: ["price", "discount"],
    effects: [
      { key: "up", direction: "up" },
      { key: "down", direction: "down" }
    ],
    lab: { autoPrice: true, targetPrice: 0.2, level: 0.2, autoPriceDiscountPct: 40, unitPrice: 0.11, available: 60 }
  },
  {
    id: "autoPriceCap",
    name: "autoPriceCap",
    tags: ["price", "guard"],
    effects: [
      { key: "up", direction: "up" },
      { key: "down", direction: "down" }
    ],
    lab: { autoPrice: true, targetPrice: 0.2, level: 0.2, autoPriceDiscountPct: 40, autoPriceCap: 0.1, unitPrice: 0.11, available: 60 }
  },
  {
    id: "minMarketPrice",
    name: "minMarketPrice",
    tags: ["risk", "floor"],
    effects: [
      { key: "up", direction: "up" },
      { key: "down", direction: "down" }
    ],
    lab: { minMarketPrice: 0.005, level: 0.0049, unitPrice: 0.01, available: 60 }
  }
];

export const QTY_PARAMS = [
  {
    id: "desiredQty",
    name: "desiredQty",
    tags: ["qty", "required"],
    effects: [
      { key: "up", direction: "up" },
      { key: "down", direction: "down" }
    ],
    lab: { desiredQty: 50, available: 60 }
  },
  {
    id: "highStockThreshold",
    name: "highStockThreshold",
    tags: ["qty", "doubling"],
    effects: [
      { key: "up", direction: "up" },
      { key: "down", direction: "down" }
    ],
    lab: { desiredQty: 50, highStockThreshold: 60, available: 70 }
  },
  {
    id: "minAcceptableQty",
    name: "minAcceptableQty",
    tags: ["qty", "partial"],
    effects: [
      { key: "up", direction: "up" },
      { key: "down", direction: "down" }
    ],
    lab: { available: 4, minAcceptableQty: 5 }
  },
  {
    id: "allowPartialOrder",
    name: "allowPartialOrder",
    tags: ["qty", "partial"],
    effects: [
      { key: "on", direction: "on" },
      { key: "off", direction: "off" }
    ],
    lab: { allowPartialOrder: false, available: 40, minAcceptableQty: 1 }
  },
  {
    id: "maxSpendPerFill",
    name: "maxSpendPerFill",
    tags: ["derived", "capital"],
    effects: [
      { key: "up", direction: "up" },
      { key: "down", direction: "down" }
    ],
    lab: { targetPrice: 0.012, desiredQty: 50, markupPct: 10 }
  }
];

export const ITEM_PARAMS = [
  {
    id: "itemId",
    name: "itemId",
    tags: ["item", "required"],
    effects: [
      { key: "on", direction: "on" },
      { key: "off", direction: "off" }
    ]
  },
  {
    id: "label",
    name: "label",
    tags: ["display"]
  },
  {
    id: "itemType",
    name: "itemType",
    tags: ["technical"]
  },
  {
    id: "rarityColor",
    name: "rarityColor",
    tags: ["display"]
  },
  {
    id: "active",
    name: "active",
    tags: ["control", "arm"],
    effects: [
      { key: "on", direction: "on" },
      { key: "off", direction: "off" }
    ],
    lab: { active: false }
  }
];
