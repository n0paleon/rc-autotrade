/**
 * Annotated screenshots for the field manual.
 *
 * Every plate is a real capture of the deck in MOCK mode, cropped to the one
 * region its page is talking about. `width`/`height` are the CSS pixels of the
 * crop; the committed files are 2× captures, so they stay sharp on a retina
 * screen and in the full-size dialog. Coordinates, widths and heights of pins
 * and highlight boxes are percentages of that crop.
 *
 * Wording (label, alt text, caption, pin legend) lives in the copy bundle under
 * `plates.<id>`; pins are matched by their stable `id`, so geometry and
 * translation can change independently.
 *
 * The captures come from .qa/browser/capture-manual-plates.mjs, which also
 * prints the geometry used below. Regenerate the images and the coordinates
 * together whenever the deck layout changes.
 */
export const SHOTS = {
  loot: {
    id: "loot",
    size: "wide",
    src: "/manual/plates/loot-log.png",
    width: 992,
    height: 208,
    pins: [
      {
        id: "unit",
        x: 43.58,
        y: 9.67,
        box: { x: 36.89, y: 0.96, w: 9.09, h: 99.04 }
      },
      {
        id: "target",
        x: 61.75,
        y: 9.67,
        box: { x: 55.07, y: 0.96, w: 9.09, h: 99.04 }
      },
      {
        id: "profit",
        x: 71.74,
        y: 9.67,
        box: { x: 64.15, y: 0.96, w: 9.99, h: 99.04 }
      },
      {
        id: "margin",
        x: 80.6,
        y: 9.67,
        box: { x: 74.14, y: 0.96, w: 7.53, h: 99.04 }
      }
    ]
  },

  formPrice: {
    id: "formPrice",
    size: "portrait",
    src: "/manual/plates/target-form-price.png",
    width: 508,
    height: 350,
    pins: [
      {
        id: "liveMarket",
        x: 2.6,
        y: 23.1,
        box: { x: 3.94, y: 3.43, w: 92.13, h: 39.35 }
      },
      {
        id: "targetPrice",
        x: 46,
        y: 59,
        box: { x: 3.94, y: 53.35, w: 44.49, h: 11.32 }
      },
      {
        id: "minMarketPrice",
        x: 93.9,
        y: 59,
        box: { x: 51.57, y: 53.35, w: 44.49, h: 11.32 }
      }
    ]
  },

  cardAuto: {
    id: "cardAuto",
    size: "standard",
    src: "/manual/plates/card-auto.png",
    width: 438,
    height: 113,
    pins: [
      {
        id: "auto",
        x: 74.2,
        y: 22.44,
        box: { x: 76.87, y: 12.37, w: 19.02, h: 20.14 }
      },
      {
        id: "ceiling",
        x: 90,
        y: 43.12,
        box: { x: 52.74, y: 34.28, w: 21.92, h: 17.67 }
      },
      {
        id: "level",
        x: 73.2,
        y: 81.6,
        box: { x: 52.74, y: 58.3, w: 40.94, h: 31.1 }
      }
    ]
  },

  formQty: {
    id: "formQty",
    size: "portrait",
    src: "/manual/plates/target-form-qty.png",
    width: 508,
    height: 273,
    pins: [
      {
        id: "desired",
        x: 46,
        y: 19.3,
        box: { x: 3.94, y: 12.08, w: 44.49, h: 14.49 }
      },
      {
        id: "high",
        x: 93.9,
        y: 19.3,
        box: { x: 51.57, y: 12.08, w: 44.49, h: 14.49 }
      },
      {
        id: "min",
        x: 46,
        y: 65,
        box: { x: 3.94, y: 57.77, w: 44.49, h: 14.49 }
      },
      {
        id: "maxSpend",
        x: 93.9,
        y: 65,
        box: { x: 51.57, y: 57.77, w: 44.49, h: 14.64 }
      }
    ]
  },

  cardItem: {
    id: "cardItem",
    size: "standard",
    src: "/manual/plates/card-item.png",
    width: 468,
    height: 82,
    pins: [
      {
        id: "itemId",
        x: 52.6,
        y: 59.63,
        box: { x: 30.52, y: 43.04, w: 20.34, h: 33.16 }
      },
      {
        id: "state",
        x: 83.9,
        y: 34.15,
        box: { x: 85.33, y: 19.51, w: 11.25, h: 29.27 }
      },
      {
        id: "arm",
        x: 84.6,
        y: 70.73,
        box: { x: 86.32, y: 48.78, w: 11.97, h: 43.9 }
      }
    ]
  },

  config: {
    id: "config",
    size: "compact",
    src: "/manual/plates/config-fields.png",
    width: 378,
    height: 553,
    pins: [
      {
        id: "cooldown",
        x: 3.4,
        y: 18.23,
        box: { x: 4.23, y: 14.65, w: 91.01, h: 7.16 }
      },
      {
        id: "maxOrders",
        x: 3.4,
        y: 36.26,
        box: { x: 4.23, y: 32.68, w: 91.01, h: 7.16 }
      },
      {
        id: "markup",
        x: 3.4,
        y: 54.29,
        box: { x: 4.23, y: 50.71, w: 91.01, h: 7.16 }
      },
      {
        id: "mode",
        x: 3.4,
        y: 95.12,
        box: { x: 4.23, y: 92.23, w: 91.01, h: 5.79 }
      }
    ]
  }
};
