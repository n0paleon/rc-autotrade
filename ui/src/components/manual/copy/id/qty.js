/**
 * Page 04 — order sizing, the stock ruler, and the qty form plate.
 */
export default {
  pages: {
    qty: {
      title: "Qty dan modal",
      lede:
        "Empat field menentukan ukuran order. Satu angka turunan menentukan modal terburuk yang harus kamu siapkan.",
      thesis:
        "Naikkan desiredQty untuk order yang lebih gemuk, naikkan highStockThreshold untuk jarang menggandakan, dan naikkan minAcceptableQty untuk menolak partial receh. Qty akhir selalu dipotong ke stok yang benar-benar ada.",
      quick: {
        caption: "Baca cepat: satu angka, satu akibat",
        columns: ["Kalau kamu…", "Yang berubah"],
        rows: [
          ["Menaikkan desiredQty", "Modal per order naik; partial lebih sering kalau buku tidak sedalam itu."],
          ["Menaikkan highStockThreshold", "Qty 2× lebih jarang aktif; exposure lebih kecil."],
          ["Menaikkan minAcceptableQty", "Partial kecil ditolak; order lebih rapi tapi fill lebih sedikit."],
          ["Mematikan allowPartialOrder", "Hanya lot penuh; semua stok < desired di-skip."]
        ]
      },
      form: {
        kicker: "DI FORM EDIT TARGET",
        title: "Empat angka ukuran order di form"
      },
      scenarios: {
        kicker: "SKENARIO",
        title: "Kalau begini, qty-nya berapa",
        columns: ["Situasi", "Qty", "Catatan"],
        rows: [
          ["Stok ≥ desired, stok < high", "desired", "Order normal."],
          [
            "Stok ≥ high",
            "2 × desired, lalu dipotong stok",
            "Contoh: threshold 60, stok 70 → minta 100, jadi 70."
          ],
          [
            "Stok < desired, partial aktif, stok ≥ min",
            "seluruh stok",
            "Bukan sejumlah minimum. Stok 12 dengan min 10 tetap beli 12."
          ],
          ["Stok < min atau partial mati", "skip", "Alasan `stock-below-minimum`."],
          ["desired 6.000 dan doubling aktif", "10.000", "Clamp keras, bukan 12.000."],
          [
            "Saldo < max spend per fill",
            "tetap dicoba",
            "Bot tidak cek saldo. Marketplace bisa menolak dan target backoff."
          ]
        ]
      }
    }
  },
  params: {
    desiredQty: {
      meta: "wajib · 1–10.000",
      summary: "Qty dasar per order. Bukan target harian, total belanja, atau batas saldo.",
      effects: {
        up: {
          label: "Naik",
          text:
            "Modal per order naik dan order lebih gemuk. Risiko partial juga naik kalau buku tidak sedalam itu."
        },
        down: {
          label: "Turun",
          text:
            "Order lebih kecil dan lebih mudah full fill, tapi butuh lebih banyak order untuk mengumpulkan stok."
        }
      },
      why: [
        "Kalau stok ≥ desired, bot minta desired. Kalau stok di bawahnya, partial mengambil semua stok, bukan desired.",
        "Qty akhir selalu dipotong ke stok yang ada dan 10.000. Batas 10.000 adalah clamp keras yang mencegah satu salah ketik meminta unit dalam jumlah ekstrem.",
        "Angka ini tidak membatasi total belanja harian. Setiap sinyal bisa menjadi order baru selama gate mengizinkan."
      ],
      example: "desired 50 · stok 60 → beli 50.",
    },
    highStockThreshold: {
      meta: "wajib · ≥ desiredQty · maks 1.000.000",
      summary: "Ambang stok yang memicu qty dua kali lipat.",
      effects: {
        up: {
          label: "Naik",
          text:
            "Doubling jarang aktif. Exposure lebih kecil, tapi buku tebal bisa terlewat."
        },
        down: {
          label: "Turun",
          text:
            "Doubling lebih sering, jadi satu sinyal bisa memakai dua kali modal. Pastikan kamu siap."
        }
      },
      why: [
        "Pemicunya stok ≥ threshold. Bukan 2 × threshold dan bukan 2 × stok.",
        "Qty tetap dipotong ke stok dan 10.000. Contoh: threshold 60, stok 70 → minta 100, jadi 70.",
        "Threshold = desired membuat doubling aktif setiap kali order normal bisa jalan.",
        "Kalau tidak mau doubling, set ke 1.000.000. Batas atasnya memang untuk mematikan fitur."
      ],
      example: "desired 50 · high 100 · stok 120 → beli 100.",
    },
    minAcceptableQty: {
      meta: "wajib · 1–desiredQty",
      summary: "Batas bawah untuk membeli sisa stok secara partial.",
      effects: {
        up: {
          label: "Naik",
          text: "Partial kecil di-skip. Order lebih rapi, tapi fill lebih sedikit."
        },
        down: {
          label: "Turun",
          text:
            "Lebih banyak partial kecil. Stok lebih cepat terkumpul, tapi slot cooldown dan rate cepat habis."
        }
      },
      why: [
        "Hanya dievaluasi saat stok < desiredQty.",
        "Kalau lolos, bot membeli seluruh stok yang ada, bukan sejumlah minimum.",
        "Set ke desiredQty sama dengan mematikan partial tanpa mengubah allowPartialOrder."
      ],
      example: "min 10 · stok 12 · desired 50 → beli 12.",
    },
    allowPartialOrder: {
      meta: "opsional · default true",
      whyTitle: "Kenapa default-nya begini",
      summary: "Izin membeli di bawah desiredQty.",
      effects: {
        on: {
          label: "Aktif",
          text: "Bisa membeli sisa stok di atas min. Lebih banyak fill, tapi lebih banyak order kecil."
        },
        off: {
          label: "Mati",
          text: "Hanya lot penuh. Lebih rapi, tapi fill lebih jarang dan minAcceptableQty tidak dipakai."
        }
      },
      why: [
        "Kalau false, setiap stok < desired langsung skip, berapa pun minAcceptableQty.",
        "Partial tetap memakai satu slot cooldown dan satu slot rate. Sepuluh partial kecil bisa menghabiskan jatah satu fill besar.",
        "Default true karena stok termurah sering lebih tipis dari desired."
      ],
      example: "desired 50 · stok 40 · partial aktif → beli 40; partial mati → skip.",
    },
    maxSpendPerFill: {
      meta: "turunan · tidak disimpan · tidak dikirim",
      summary: "Perkiraan modal terburuk per fill: ceiling efektif × desired × 2 × (1 + markup/100).",
      effects: {
        up: {
          label: "Naik",
          text:
            "Saldo yang harus disiapkan naik. Bisa terjadi kalau ceiling, desired, atau markup naik."
        },
        down: {
          label: "Turun",
          text:
            "Modal per fill lebih kecil, tapi fill bisa lebih sering kalau qty ikut kecil."
        }
      },
      why: [
        "Faktor 2 selalu ikut, walaupun doubling tidak aktif hari ini. Ini kasus terburuk, bukan rata-rata.",
        "Ini bukan limit yang ditegakkan bot. Worker tidak memeriksa saldo sebelum order.",
        "Kalau saldo kurang, marketplace bisa menolak dan target masuk backoff."
      ],
      example: "ceiling 0,012 · desired 50 · markup 10 % → 1,32 RLT.",
      saran: "Siapkan saldo di atas angka ini, bukan pas-pasan.",
    }
  },
  figures: {
    stockRuler: {
      zones: { skip: "skip", partial: "partial", normal: "qty normal", double: "double" },
      marks: { min: "min", desired: "desired", high: "high", stock: "stok" },
      legend: [
        "0-4 · stok < min → skip",
        "5-49 · stok < desired → beli partial (semua stok)",
        "50-99 · qty = desired",
        "100+ · qty = 2 × desired, lalu di-clamp ke stok"
      ],
      caption:
        "desired 50, high 100, min 5, stok pasar 120. Stok 120 berarti qty 100. Bila stok 70, qty tetap 100 tetapi di-clamp menjadi 70."
    }
  },
  plates: {
    formQty: {
      label: "PLATE 04 · FIELD QTY",
      alt:
        "Potongan form Edit target: field Desired qty, High stock threshold, Min acceptable qty, dan keluaran Max spend per fill.",
      caption:
        "Empat angka ukuran order di form yang sama. MAX SPEND PER FILL bukan input: nilainya mengikuti ceiling efektif × 2 × desiredQty × (1 + markup / 100).",
      pins: {
        desired: {
          label: "DESIRED QTY",
          text:
            "Ukuran order normal. Saat stok mencapai angka ini, qty = desiredQty; kalau buku lebih tipis, qty dipotong stok."
        },
        high: {
          label: "HIGH STOCK THRESHOLD",
          text:
            "Saat stok mencapai angka ini, order diminta 2 × desiredQty lalu dipotong stok. Naikkan untuk jarang menggandakan."
        },
        min: {
          label: "MIN ACCEPTABLE QTY",
          text:
            "Partial di bawah angka ini di-skip. Stok 4 dengan min 5 tidak dibeli; partial aktif pun tetap tunduk pada batas ini."
        },
        maxSpend: {
          label: "MAX SPEND PER FILL",
          text:
            "Modal terburuk satu fill: ceiling efektif × 2 × desiredQty × (1 + markup / 100). Siapkan saldo di atas angka ini, bukan di atas target × desiredQty."
        }
      }
    }
  }
};
