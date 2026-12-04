/**
 * Page 07 — the calculator page, the lab UI copy, skip reasons and the decision
 * trace. `lib/manual.js` returns keys and pre-formatted values; this bundle
 * turns them into sentences.
 */
export default {
  pages: {
    kalkulator: {
      title: "Kalkulator dan diagnosis",
      lede:
        "Isi angka seperti mengisi target. Verdict dan jejak keputusan menunjukkan di mana satu frame berhenti — tanpa menghubungi worker.",
      thesis:
        "Ubah satu variabel, lihat keputusan dan modalnya, lalu cocokkan gejala di tabel diagnosis. Jangan mengubah tiga angka sekaligus; kamu tidak akan tahu mana yang bekerja.",
      labBlock: { kicker: "COBA", title: "Uji satu frame" },
      diagnosis: {
        kicker: "DIAGNOSA",
        title: "Kalau hasil belum sesuai",
        columns: ["Gejala", "Penyebab paling mungkin", "Yang diubah"],
        rows: [
          [
            "Tidak pernah dapat fill",
            "Target terlalu rendah, diskon terlalu besar, floor terlalu tinggi, atau item terlalu tipis.",
            "Turunkan target 5–10 %, turunkan diskon 5–10 poin, atau turunkan floor. Satu per satu."
          ],
          [
            "Sering fill tapi harga jelek",
            "Target terlalu tinggi, diskon terlalu kecil, cap longgar, atau markup terlalu besar.",
            "Turunkan target, naikkan diskon, ketatkan cap, atau kembalikan markup ke 0."
          ],
          [
            "Banyak partial kecil",
            "desiredQty jauh di atas kedalaman buku, min terlalu rendah, partial aktif.",
            "Turunkan desired atau naikkan min. Matikan partial kalau hanya mau lot besar."
          ],
          [
            "Profit negatif padahal beli di bawah target",
            "Markup membuat fill lebih mahal, atau target acuannya terlalu tinggi.",
            "Kurangi markup, audit harga unit vs target, lalu turunkan target kalau perlu."
          ],
          ["Doubling kejadian terus", "highStockThreshold terlalu rendah.", "Naikkan threshold atau set ke 1.000.000."],
          [
            "Berhenti beli saat harga murah",
            "Floor terlalu tinggi, atau level auto baru turun setelah 60 detik.",
            "Turunkan floor kalau valuasi masih valid; pahami jeda regime."
          ]
        ],
        prose:
          "Kumpulkan minimal 20–30 fill atau dua minggu data sebelum menyimpulkan. Satu fill bisa kebetulan bagus atau kebetulan jelek."
      },
      liveChecklist: {
        kicker: "CHECKLIST",
        title: "Sebelum pindah ke live",
        items: [
          "Kamu bisa menjelaskan harga wajar item dan alasan di baliknya.",
          "Ceiling, diskon, dan qty sudah diuji di shadow minimal beberapa hari.",
          "Cap dan floor terpasang kalau auto price aktif.",
          "Max spend per fill masih di dalam modal yang siap kamu kehilangan.",
          "Markup mulai dari 0 atau kecil, bukan langsung besar.",
          "Kamu tahu cara berhenti: mode off, dan kamu memang akan memakainya kalau perlu."
        ]
      },
      finalNote: {
        title: "Pesan terakhir",
        body:
          "Bot cuma mengeksekusi angka yang kamu beri. Kalau kamu belum bisa menjelaskan kenapa item ini layak dibeli di harga tertentu, jangan pasang target dulu."
      }
    }
  },
  lab: {
    kicker: "KALKULATOR",
    title: "Kalkulator keputusan",
    intro: "Ubah angka buat lihat keputusan dan modal sebelum ada order sungguhan.",
    mode: {
      legend: "Mode trading",
      groupAria: "Mode trading",
      options: {
        off: { label: "OFF", hint: "tidak menghitung" },
        shadow: { label: "SHADOW", hint: "mencatat saja" },
        live: { label: "LIVE", hint: "mengirim order" }
      },
      hints: {
        off: "OFF: plan_order berhenti sebelum harga dan stok dibaca.",
        shadow: "SHADOW: keputusan dicatat, order tidak dikirim, budget tetap terpakai.",
        live: "LIVE: order benar-benar dikirim (butuh sesi Rollercoin)."
      }
    },
    fields: {
      targetPrice: { label: "Target price (RLT)", hint: "Ceiling manual. Fallback saat auto belum punya level." },
      unitPrice: { label: "Ask termurah (RLT)", hint: "Harga listing termurah di frame ini." },
      desiredQty: { label: "Desired qty", hint: "" },
      available: { label: "Stok level", hint: "Stok listing termurah, bukan total buku." },
      highStockThreshold: { label: "High stock threshold", hint: "" },
      minAcceptableQty: { label: "Min acceptable qty", hint: "" },
      level: { label: "Market level (RLT)", hint: "Level yang dilacak worker. Dipakai auto price dan floor." },
      markupPct: { label: "Total price markup (%)", hint: "Runtime setting, bukan field target." },
      discount: { label: "Discount %", hint: "" },
      maxCeiling: { label: "Max ceiling (RLT)", placeholder: "No cap" },
      floor: {
        label: "Min market price / floor (RLT)",
        placeholder: "No floor",
        hint: "Beli berhenti hanya jika level < floor. Tepat di floor masih boleh."
      }
    },
    toggles: {
      arm: { title: "Arm target", hint: "Matikan untuk melihat alasan tidak aktif." },
      auto: { title: "Auto target price", hint: "Ceiling = level × (1 - diskon / 100), dibatasi cap." },
      partial: { title: "Allow partial order", hint: "Beli semua stok yang tersisa bila di atas minimum." }
    },
    presets: {
      label: "Skenario cepat",
      reset: "Reset",
      items: {
        normal: { label: "Beli normal", note: "Harga di bawah target, stok cukup untuk desired qty." },
        double: { label: "Stok menumpuk", note: "Stok menembus high stock threshold. Jumlahnya dikalikan dua." },
        partial: { label: "Beli sebagian", note: "Stok di bawah desired qty tetapi masih di atas minimum." },
        "too-small": { label: "Stok terlalu kecil", note: "Stok di bawah minAcceptableQty. Sinyal dilewati." },
        "too-expensive": { label: "Harga kemahalan", note: "Ask termurah di atas ceiling. Tidak ada pembelian." },
        "at-target": { label: "Tepat di target", note: "Harga persis di ceiling tetap lolos. Stok memicu doubling." }
      }
    },
    verdict: {
      buy: "BELI",
      skip: "SKIP",
      noOrder: "Tidak ada order",
      unitOne: "unit",
      unitMany: "unit",
      doubled: "qty ganda",
      buySub: "{qty} {units} · {notional} RLT",
      buySubDoubled: "{qty} {units} · {doubled} · {notional} RLT",
      shadow: "SHADOW · TIDAK DIKIRIM",
      live: "LIVE · GATE BERLAKU",
      off: "OFF"
    },
    metrics: {
      ceiling: "Ceiling efektif",
      ceilingAuto: "auto / fallback",
      ceilingManual: "targetPrice",
      qty: "Qty",
      qtyDoubled: "2 × desired",
      qtyNormal: "desired / partial",
      notional: "Notional",
      notionalSub: "ask × qty",
      total: "Total price + markup",
      markupSub: "markup {pct}%",
      profit: "Estimasi profit",
      profitSub: "(ceiling − ask) × qty",
      margin: "Margin (loot)",
      marginSub: "profit ÷ (target × qty)"
    },
    priceCompare: {
      ask: "Ask termurah",
      ceiling: "Ceiling efektif",
      caption: "Garis emas menandai ceiling. Selama bar ask berhenti di kiri garis, bot boleh beli.",
      over: "Bar ini melewati garis: skip."
    },
    notes: {
      auto: "Auto",
      autoInactive: "Nonaktif: ceiling = targetPrice.",
      autoPending: "Belum ada level yang bisa dipakai. Ceiling memakai fallback targetPrice.",
      autoFormula: "Level {level} × (1 - {discount}%) → {derived}{cap} = {ceiling}.",
      autoCap: ", cap {cap}",
      floor: "Floor",
      floorNone: "Tidak dipasang.",
      floorBelow: "Level di bawah floor. Beli dihentikan sebelum harga dibaca.",
      floorAt: "Level tepat di floor. Masih boleh beli.",
      floorClear: "Level di atas floor. Guard tidak aktif.",
      maxSpend: "Max spend / fill",
      maxSpendNote:
        "{amount} RLT. Hitungannya ceiling × desired × 2 × (1 + markup / 100). Angka perkiraan, bukan cek saldo."
    },
    missions: {
      label: "Coba ini",
      askAbove: "Ask di atas ceiling",
      stockBelowMin: "Stok < minimum",
      doubleClamp: "Doubling lalu clamp",
      capHolds: "Cap menahan ceiling",
      floorBlocks: "Floor memblokir",
      markup50: "Markup 50%"
    },
    disclaimer: {
      title: "Kalkulator ini tidak mengirim order",
      body:
        "Mode LIVE di kalkulator tetap tidak menyentuh worker. Angka profit di atas adalah estimasi memakai ceiling saat ini. Profit yang dicatat worker memakai ceiling saat order dipicu dan jumlah yang benar-benar terisi."
    }
  },
  reasons: {
    paused: {
      title: "Mode OFF",
      text: "Trading sedang off. Tidak ada yang dihitung dan budget cooldown tidak terpakai."
    },
    inactive: {
      title: "Target tidak di-arm",
      text: "Target tersimpan, tetapi saklar arm-nya mati."
    },
    "below-market-floor": {
      title: "Di bawah market floor",
      text: "Level pasar yang dilacak jatuh di bawah minMarketPrice, jadi pembelian baru dihentikan."
    },
    "invalid-price": {
      title: "Harga tidak valid",
      text: "Listing termurah tidak punya harga yang bisa dipakai (kosong, nol, atau bukan angka)."
    },
    "no-stock": {
      title: "Tidak ada stok",
      text: "Level termurah menyediakan kurang dari satu unit."
    },
    "price-above-target": {
      title: "Di atas ceiling",
      text: "Harga unit termurah berada di atas ceiling efektif lebih dari 1e-9."
    },
    "stock-below-minimum": {
      title: "Stok di bawah minimum",
      text: "Stok di bawah desiredQty dan partial dimatikan, atau stok berada di bawah minAcceptableQty."
    }
  },
  trace: {
    headKicker: "JEJAK KEPUTUSAN",
    headNote: "Urutan pemeriksaan sama dengan plan_order(). Pemeriksaan setelah titik berhenti tidak dijalankan.",
    modeFail: "Mode trading OFF",
    modePass: "Mode mengizinkan planning",
    activeFail: "Target tidak di-arm",
    activePass: "Target di-arm",
    floorFail: "Level pasar di bawah floor",
    floorPass: "Market floor aman",
    floorNa: "Tidak ada market floor",
    priceFail: "Harga tidak bisa dipakai",
    pricePass: "Harga adalah angka positif",
    stockFail: "Level tidak punya stok",
    stockPass: "Level punya minimal satu unit",
    ceilingFail: "Ask di atas ceiling",
    ceilingPass: "Ask di atau di bawah ceiling",
    ceilingPassDetail: "{ask} ≤ {ceiling} RLT",
    quantityDoubled: "Stok menumpuk: qty dasar digandakan",
    quantityNormal: "Qty normal",
    quantityDoubledDetail: "stok {stock} ≥ high-stock {high} → {qty}",
    quantityNormalDetail: "stok {stock} ≥ desired {desired} → {qty}",
    quantityPartial: "Order partial",
    quantityPartialDetail: "stok {stock} < desired {desired}, partial diizinkan → {qty}",
    quantityFail: "Stok di bawah desired dan partial mati, atau di bawah minimum",
    clampPass: "Qty di-clamp",
    clampPassDetail: "{requested} → {final} (stok {stock}, maks {max})"
  }
};
