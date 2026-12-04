/**
 * Page 03 — auto price, the auto-price trace figure, and the auto ceiling plate.
 */
export default {
  pages: {
    auto: {
      title: "How auto price picks a level",
      lede:
        "Auto price does not use the raw cheapest ask. It builds a level that has “matured”, then derives the ceiling from that level. Every delay has a reason.",
      thesis:
        "A single cheap tick is a buy signal, not a new level. The level moves only after the price holds, and a crash only counts as a level change after 60 seconds when the engine can actually buy.",
      mechanics: {
        kicker: "MECHANICS",
        title: "Four numbers, four reasons",
        columns: ["Delay", "What happens", "Why this number"],
        rows: [
          [
            "5 seconds",
            "The price must hold before it counts.",
            "p99 order round-trip in production is about 4 seconds. A wick you could not buy must not drag the level."
          ],
          [
            "15 seconds",
            "One bucket is flattened with a time-weighted median.",
            "A bait listing that appears for a single frame does not carry enough weight to become the median."
          ],
          [
            "20 seconds",
            "Level EMA: the longer the gap between samples, the faster the level catches up.",
            "One constant handles items that move every second and miners quoted once a minute."
          ],
          [
            "60 seconds",
            "A price below the ceiling only counts as a real crash after this.",
            "If a cheap price holds that long while the engine could buy, the market is probably really moving."
          ]
        ]
      },
      formula: {
        name: "Auto ceiling",
        expression: "ceiling = level × (1 - discount / 100)\nceiling = min(ceiling, cap)   if a cap is set",
        note:
          "The level is the processed result above, not the cheapest ask. The cap can only lower the ceiling, never raise it.",
        example: "Level `0.014` and discount `20 %` → ceiling `0.0112` RLT."
      },
      card: {
        kicker: "ON THE TARGET CARD",
        title: "How the card shows that ceiling"
      },
      scenarios: {
        kicker: "SCENARIO",
        title: "When this happens, what does the level do",
        columns: ["Situation", "Level", "Decision"],
        rows: [
          ["A stray listing one tick below the ceiling", "Unchanged.", "Still a buy signal. This is what you want to catch."],
          [
            "A cheap price holds for less than 5 seconds",
            "Does not enter the median.",
            "No order unless it is still below the ceiling when the frame arrives."
          ],
          ["The normal price rises 20 %", "Follows through the 20-second EMA.", "The ceiling rises too; the cap holds if one is set."],
          ["A 50 % crash holds for 5 seconds", "Not changed yet.", "If the ask is below the ceiling and the engine can act, the bot buys."],
          [
            "A crash holds for 60 seconds while the engine can act",
            "Drops to the crash price.",
            "The ceiling drops too; an earlier ask may now be above the ceiling and buying stops."
          ],
          [
            "A crash lasts 60 seconds but the engine is backing off",
            "Stays at the old level.",
            "The regime is not accepted until the engine can act again."
          ],
          ["A thin feed, one price per minute", "Catches up to the new price.", "Normal for a miner that rarely appears in frames."]
        ]
      },
      calibration: {
        kicker: "CALIBRATION",
        title: "How to pick a discount without guessing",
        items: [
          "Work out a fair level from prices that appear often over 1–3 days, not from today's listings.",
          "Note the normal correction and the deep correction for that item. If normal is 8 % and deep is 18 %, a 10–12 % discount hits often; 18–20 % is rarer.",
          "Pick one number that matches your patience, then test it in shadow for a few days.",
          "Move 5–10 points per change. A 30-point change only gives you a new guess, not a comparison."
        ],
        note: {
          title: "The 40 % default is not sacred",
          body:
            "It is only a starting point: deep enough for many items, but still with a chance to fill. An item with an 8 % correction will feel slow at 40 %; a wild item can feel too close at 15 %."
        }
      }
    }
  },
  figures: {
    autoTrace: {
      chartAria: "Price chart: a cheap one-tick spike, then a sustained crash that lowers the level",
      highlightAria: "Highlight {n}: {label}",
      yAxis: ["1.00", "0.60", "0.30"],
      levelLabel: "LEVEL 1.00",
      ceilingLabel: "CEILING 0.60",
      pins: {
        tick: {
          label: "1 tick at 0.50",
          text:
            "The ask touches 0.50 RLT for one frame, then disappears. Because 0.50 ≤ ceiling 0.60, this is a buy signal, not a level sample."
        },
        buy: {
          label: "Buy zone",
          text:
            "Every price below the ceiling line (0.60) may be bought. A price exactly at the ceiling also passes."
        },
        crash: {
          label: "Sustained crash",
          text:
            "The ask holds at 0.50. The engine cannot buy it (cooldown, rate limit, empty stock) and the 60-second regime window starts."
        },
        level: {
          label: "Level follows down",
          text:
            "After 60 seconds, 0.50 is accepted as the new level. The ceiling becomes 0.30, and the ask at 0.50 is now above the ceiling: buying stops."
        }
      },
      caption:
        "Worked example with a level of 1.00 RLT and a 40 % discount (ceiling 0.60). Time and price scales are simplified. The sequence matters, not the exact seconds."
    }
  },
  plates: {
    cardAuto: {
      label: "PLATE 03 · AUTO CEILING",
      alt:
        "Market and target block on the NEON SHARD card: market price, AUTO -20% chip, derived ceiling, then LEVEL, BASE, and MIN rows.",
      caption:
        "Auto mode on the target card. The matured level and the discount from the form produce a ceiling below LEVEL; while the cheapest ask stays above the ceiling, the bot just waits. The numbers on screen come from MOCK.",
      pins: {
        auto: {
          label: "AUTO −DISCOUNT",
          text:
            "A marker for the rule in force: ceiling = level × (1 − discount / 100). The percentage comes from the target form and can be changed there."
        },
        ceiling: {
          label: "CEILING",
          text:
            "The highest price you may pay right now. It is not the stored targetPrice; that field acts as BASE while the level is unknown."
        },
        level: {
          label: "LEVEL · BASE · MIN",
          text:
            "LEVEL is the matured market (not the raw ask), BASE is the manual targetPrice, and MIN is the optional floor. Compare the ceiling with LEVEL: the gap is what you are waiting for."
        }
      }
    }
  }
};
