/**
 * Page 05 — item identity, cosmetic fields, the arm switch, and the card-head plate.
 */
export default {
  pages: {
    item: {
      title: "Item, label, and switches",
      lede:
        "Only itemId and active change the buy decision. The rest help you read the deck; they do not change the price.",
      thesis:
        "Pick a liquid item first. Once the item is right, label and colour are cosmetic, while active is a per-target brake you can use without deleting history.",
      card: {
        kicker: "ON THE TARGET CARD",
        title: "Identity and switches on the card head"
      },
      fields: {
        kicker: "DISPLAY & TECHNICAL",
        title: "Three fields that do not change the order",
        columns: ["Field", "Used for", "If wrong"],
        rows: [
          [
            "label",
            "The name on the card, loot log, and search. Automatic, max 48 characters.",
            "Orders still run. You just have a harder time reading the results."
          ],
          [
            "itemType",
            "Item-info lookup and the purchase payload. Default mutation_component.",
            "Lookup is slower. A frame carrying the right type corrects it."
          ],
          ["rarityColor", "Card colour accent. 6-digit hex from item-info.", "No effect on orders."]
        ]
      },
      criteria: {
        kicker: "SELECTION",
        title: "Item criteria before you hunt",
        items: [
          "**Several sellers.** One listing is not a market; it is one person's intent.",
          "**Frames often enough.** An item that appears once a day is hard to test and hard to resell.",
          "**A deep enough book.** Cheapest stock of 2 units will make desired 50 always partial.",
          "**A fair spread.** A buy-sell gap that is too wide makes a fair price hard to trust.",
          "**Not a pumped price.** A price pushed up by chatter is not a fair price."
        ],
        note: {
          title: "Mode off beats active",
          body:
            "An armed target still stops when trading mode is off. Turn off a per-target switch only when you want one item to stop without stopping the whole operation."
        }
      }
    }
  },
  params: {
    itemId: {
      meta: "required · 6–64 characters · ID or URL",
      summary:
        "The item you hunt. The first business decision: an illiquid item makes every other parameter useless.",
      whyTitle: "Why the rule is this",
      effects: {
        on: {
          label: "Liquid",
          text:
            "There are several sellers and frames appear often. The level is more trustworthy and fills are more likely."
        },
        off: {
          label: "Thin",
          text:
            "One listing can move the whole level. Your fair price is really just a guess at one seller's intent."
        }
      },
      why: [
        "6–64 characters from letters, digits, hyphen, or underscore. Marketplace URLs are accepted too; the ID comes from the last path segment.",
        "One ID may appear only once in the target list. Frame matching ignores upper or lower case.",
        "An item that never appears in a frame will never produce an order, however good its numbers."
      ],
      example: "6571aa39ca8bfef34adcd9e9"
    },
    label: {
      meta: "optional · automatic · max 48 characters",
      summary: "A name for yourself. Helps with auditing; does not change the order.",
      whyTitle: "Why the limit is this",
      why: [
        "Usually filled automatically from rarity and item name.",
        "Used for display, the loot log, and search. It does not affect matching or price."
      ],
      example: "“Uncommon Green Screen of Death”"
    },
    itemType: {
      meta: "optional · default mutation_component",
      summary: "Used when looking up item-info and sending the purchase. Not a buy condition.",
      whyTitle: "Why it is this",
      why: [
        "The resolver tries mutation_component, miner, rack, battery until the item is found.",
        "If a frame carries a different type, the worker stores it for the next purchase.",
        "A wrong type usually only makes the lookup slower, not the price wrong."
      ],
      example: "miner, rack, battery, mutation_component"
    },
    rarityColor: {
      meta: "optional · 6-digit hex",
      summary: "Card colour. Purely cosmetic.",
      whyTitle: "Why it is this",
      why: [
        "Taken automatically from item-info.",
        "Does not affect matching, planning, or orders."
      ],
      example: "ff6bcb"
    },
    active: {
      meta: "optional · default true",
      summary: "Per-target switch. Stops a target without deleting data or history.",
      whyTitle: "Why the default is this",
      effects: {
        on: { label: "On", text: "The target joins planning while the mode allows." },
        off: { label: "Off", text: "The target is skipped before price and stock are read." }
      },
      why: [
        "Default true so a new target joins planning immediately; turning it off is an explicit action.",
        "Mode off stops every target first, including armed ones.",
        "Disarming does not delete profit history. Data and reports stay.",
        "Use this switch to pause one item without stopping the rest of the operation."
      ],
      example: "An off target still shows market data, but never buys.",
    }
  },
  plates: {
    cardItem: {
      label: "PLATE 05 · CARD HEAD",
      alt:
        "NEON SHARD target card head: avatar, label, PARTS type badge, ID 6571aa…d9e9, HUNT chip, and an armed arm switch.",
      caption:
        "The target card head. Label and avatar colour are only cosmetic; what changes the buy decision is itemId, active, and the price and qty fields in the form.",
      pins: {
        itemId: {
          label: "ITEM ID",
          text:
            "The identity used for the item-info lookup and the purchase payload. The label above it is display only; copy the ID with this button."
        },
        state: {
          label: "STATE CHIP",
          text:
            "Runtime state, not an input. HUNT means the target is armed and the engine is watching market frames for this item."
        },
        arm: {
          label: "ARM TOGGLE",
          text:
            "The per-target active switch. Turn it off to stop one item without deleting history or stopping the whole deck."
        }
      }
    }
  }
};
