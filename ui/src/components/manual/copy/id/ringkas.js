/**
 * Page 01 — the cover and the short version of the whole guide.
 *
 * Plain data only: markers are interpreted by `RichText`, and every array here
 * mirrors the same array in `en/ringkas.js`.
 */
export default {
  pages: {
    ringkas: {
      kicker: "PANDUAN BISNIS · REV 1.1",
      heroTitle: ["Cara deck ini", "cari untung."],
      heroLede:
        "Bot tidak menebak arah pasar. Ia membandingkan ask termurah dengan ceiling yang kamu tentukan, lalu memilih beli atau skip. Panduan ini menjelaskan angka di balik keputusan itu, bukan tombol di layar.",
      badges: ["7 halaman", "14 field target", "1 kalkulator", "contoh angka"],
      startParameters: "Mulai dari parameter harga",
      openCalculator: "Buka kalkulator",
      rules: [
        { title: "Aturan 1", body: "Target price adalah **harga wajar versi kamu**, bukan target jual." },
        { title: "Aturan 2", body: "Diskon auto adalah **pemicu beli**, bukan margin yang dijanjikan." },
        { title: "Aturan 3", body: "Markup adalah **izin bayar lebih**, bukan biaya tetap." }
      ],
      heroNote:
        "Bot hanya mengeksekusi angka yang kamu berikan. Kalau ceiling-nya masuk akal, hasilnya lebih masuk akal. Screenshot di halaman berikutnya menunjukkan di mana angka itu tinggal, bukan menggantikan penjelasannya. Angka di panduan ditulis dengan koma (0,012); kolom input memakai titik (0.012). Nilainya sama. Contoh memakai data MOCK, jadi angka pasar kamu pasti berbeda.",
      checks: {
        kicker: "KEPUTUSAN",
        title: "Urutan cek sebelum beli",
        intro:
          "Bot berhenti di cek pertama yang gagal. Ini sebabnya alasan skip selalu spesifik, dan sebabnya memperbaiki satu field sering cukup.",
        columns: ["Cek", "Hasil", "Efeknya"],
        rows: [
          ["Mode trading off", "paused", "Berhenti sebelum harga dan stok dibaca. Cooldown tidak terpakai."],
          ["Target tidak di-arm", "inactive", "Target dilewati, data pasar tetap diperbarui."],
          ["Level pasar < floor", "below-market-floor", "Tidak ada order baru, walau ask termurah sangat murah."],
          ["Ask tidak valid atau stok < 1", "invalid-price / no-stock", "Frame dilewati; tidak ada yang bisa dibeli."],
          ["Ask > ceiling + 1e-9", "price-above-target", "Stok sebanyak apa pun tidak menolong. Harga tetap penghalang."],
          [
            "Stok ≥ desiredQty",
            "beli",
            "Qty = desiredQty, atau 2× desiredQty saat stok ≥ highStockThreshold; lalu dipotong stok dan 10.000."
          ],
          [
            "Stok < desiredQty",
            "partial / stock-below-minimum",
            "Beli seluruh stok kalau partial aktif dan stok ≥ min; kalau tidak, skip."
          ]
        ]
      },
      profit: {
        kicker: "HITUNGAN",
        title: "Profit tercatat bukan uang tunai",
        paragraphs: [
          "Bot mencatat **(ceiling − harga beli) × qty**. Ceiling adalah acuan yang kamu set, bukan harga jual. Selama barangnya belum laku, profit itu masih klaim di atas stok.",
          "Karena acuannya ceiling, menaikkan target membuat profit tercatat ikut naik tanpa membuat belanjamu lebih baik. Untuk menilai strategi, bandingkan juga harga beli dengan level pasar."
        ],
        columns: ["Angka", "Rumus", "Menjawab"],
        rows: [
          ["Profit tercatat", "(ceiling − harga beli) × qty", "Selisih terhadap harga wajar yang kamu set."],
          ["Margin ekonomi", "(level − harga beli) ÷ level", "Seberapa murah kamu beli dibanding pasar."],
          ["Margin modal", "profit ÷ spend", "Return terhadap uang yang benar-benar keluar."]
        ],
        formula: {
          name: "Contoh satu fill",
          expression: "level 0,014 · target 0,012 · beli 0,011 · qty 50",
          note:
            "Profit tercatat 0,05 RLT. Terhadap ceiling itu 8,3 %. Terhadap level pasar, kamu beli 21,4 % lebih murah.",
          example:
            "Dua persentase itu benar sekaligus. Jangan memakai yang lebih kecil untuk menyimpulkan strategi buruk, atau yang lebih besar untuk menyimpulkan strategi hebat."
        },
        screenshotNote:
          "Penanda bernomor di screenshot menunjuk baris yang sedang dibahas; daftar di bawah gambar memakai nomor yang sama. Tombol **Ukuran penuh** membuka tangkapan layar yang lebih besar."
      },
      order: {
        kicker: "MULAI",
        title: "Urutan mengisi angka",
        items: [
          "**Item.** Pilih item dengan beberapa penjual dan frame yang cukup sering.",
          "**Ceiling.** Tentukan targetPrice, atau auto price dengan diskon dan cap.",
          "**Qty.** Pilih desiredQty yang muat di kedalaman buku dan di modalmu.",
          "**Rem.** Pasang minMarketPrice di level yang membatalkan alasan belimu.",
          "**Modal.** Hitung max spend per fill, lalu siapkan saldo di atasnya.",
          "**Uji.** Jalankan shadow beberapa hari. Ubah satu angka per percobaan."
        ],
        note: {
          title: "Satu pertanyaan sebelum arm",
          body:
            "Kalau kamu belum bisa menjelaskan kenapa item ini layak dibeli di harga tersebut, jangan pasang target. Bot tidak bisa menggantikan alasan yang belum ada."
        }
      }
    }
  },
  figures: {
    chain: {
      aria: "Alur satu frame pasar",
      kicker: "SATU FRAME = SATU KEPUTUSAN",
      note: "per target",
      steps: [
        { title: "TARGET", meta: "harga wajar + qty" },
        { title: "FRAME", meta: "listing termurah" },
        { title: "PLAN", meta: "beli atau skip" },
        { title: "GATES", meta: "modal + risiko" },
        { title: "ORDER", meta: "totalPrice + markup" },
        { title: "FILL", meta: "harga beli nyata" }
      ]
    }
  },
  plates: {
    loot: {
      label: "PLATE 01 · LOOT LOG",
      alt:
        "Empat baris loot log dari sesi MOCK: waktu, item, jumlah terkirim, stok siap saat sinyal, jumlah didapat, unit, total, target, profit, dan margin.",
      caption:
        "Empat baris terakhir loot log. Satu baris adalah satu fill: unit × qty = total, sedangkan profit dan margin dihitung terhadap target yang berlaku saat order dikirim. Angka pasar di sini berasal dari MOCK.",
      pins: {
        unit: {
          label: "UNIT",
          text:
            "Harga rata-rata per unit yang benar-benar dibayar. Markup bisa membuat angka ini sedikit di atas ask yang memicu order."
        },
        target: {
          label: "TARGET",
          text:
            "Ceiling yang dipakai saat frame order dievaluasi. Profit dan margin di baris ini dihitung dari angka ini, bukan dari harga jual."
        },
        profit: {
          label: "PROFIT",
          text:
            "(target − unit) × qty. Inilah nilai yang dipersistenkan sebagai profit all time di kartu target."
        },
        margin: {
          label: "MARGIN",
          text:
            "(target − unit) ÷ target. Margin terhadap ceiling, bukan terhadap level pasar; dua persentase itu menjawab pertanyaan berbeda."
        }
      }
    }
  }
};
