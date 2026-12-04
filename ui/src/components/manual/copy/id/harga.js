/**
 * Page 02 — the five price fields, their parameter cards, and the price form plate.
 */
export default {
  pages: {
    harga: {
      title: "Parameter harga",
      lede:
        "Lima field menentukan harga berapa yang boleh dibayar, seberapa dalam menunggu, dan kapan berhenti. Ini bagian yang paling menentukan untung atau rugi.",
      thesis:
        "Naikkan target untuk membeli lebih sering, naikkan diskon untuk membeli lebih murah, pasang cap untuk membatasi saat level naik, dan pasang floor untuk berhenti saat level turun. Kalau ragu, ubah satu angka dulu.",
      quick: {
        caption: "Baca cepat: satu angka, satu akibat",
        columns: ["Kalau kamu…", "Yang berubah"],
        rows: [
          [
            "Menaikkan targetPrice",
            "Fill lebih sering; margin per fill tipis; profit tercatat naik karena acuan ikut naik."
          ],
          ["Menaikkan diskon auto", "Ceiling lebih dalam; fill lebih jarang; selisih terhadap level lebih besar."],
          ["Melonggarkan autoPriceCap", "Ceiling boleh ikut naik saat level melonjak; risiko bayar kemahalan naik."],
          ["Menaikkan minMarketPrice", "Order baru berhenti lebih awal; lebih aman dari tren turun, lebih sedikit crash dalam."]
        ]
      },
      form: {
        kicker: "DI FORM EDIT TARGET",
        title: "Tempat angka harga diisi"
      },
      scenarios: {
        kicker: "SKENARIO",
        title: "Kalau begini, dampaknya apa",
        columns: ["Situasi", "Yang terjadi", "Yang perlu diubah"],
        rows: [
          [
            "Ask termurah di atas ceiling",
            "Skip, walau stok 500 unit. Harga tetap penghalang.",
            "Turunkan target atau naikkan diskon."
          ],
          [
            "Ask tepat di ceiling",
            "Beli. Profit tercatat 0, tapi kamu sudah membeli di batas wajar.",
            "Tidak perlu apa-apa; 0 bukan kerugian."
          ],
          [
            "Target dinaikkan 10 %",
            "Fill lebih sering, profit per fill turun, profit tercatat naik karena acuan ikut naik.",
            "Nilai ulang harga wajar; jangan menilai dari profit tercatat."
          ],
          [
            "Diskon dinaikkan 20 % → 40 %",
            "Ceiling turun dari 80 % ke 60 % dari level. Fill lebih jarang, tapi edge terhadap level lebih besar.",
            "Geser 5–10 poin, lalu lihat sinyal di shadow."
          ],
          [
            "Cap dipasang di bawah hasil rumus",
            "Ceiling = cap. Level boleh naik, harga yang mau dibayar tetap.",
            "Pasang cap di harga wajar maksimal."
          ],
          [
            "Floor di atas level pasar",
            "Semua order baru berhenti, walau ask termurah sangat murah.",
            "Turunkan floor kalau valuasi masih valid."
          ],
          [
            "Auto aktif tapi level belum ada",
            "Ceiling memakai targetPrice sebagai fallback.",
            "Biarkan; level terbentuk setelah frame pertama."
          ],
          [
            "Crash saat engine sibuk",
            "Level tidak turun selama 60 detik. Ask tetap sinyal beli, tapi eksekusi menunggu engine bisa bertindak.",
            "Pahami jeda regime; ini bukan kerusakan."
          ]
        ]
      },
      mistakes: {
        title: "Tiga kesalahan yang paling mahal",
        items: [
          "**Target di atas level pasar.** Bot membeli di harga normal dan mencatat “profit” karena acuannya juga tinggi.",
          "**Diskon terlalu kecil.** Auto price menyala, tapi ceiling-nya praktis menyentuh level. Tidak ada edge.",
          "**Floor tidak dipasang.** Bot terus membeli saat pasar turun, karena setiap ask murah terlihat seperti peluang."
        ]
      }
    }
  },
  params: {
    targetPrice: {
      meta: "wajib · > 0 · ≤ 1.000.000 RLT · maks 6 desimal",
      summary: "Batas bayar tertinggi per unit, sekaligus acuan profit yang dicatat.",
      effects: {
        up: {
          label: "Naik",
          text:
            "Bot lebih sering beli, tapi harga masuk lebih tinggi dan margin per fill tipis. Profit tercatat ikut naik karena acuannya naik, jadi belum tentu untung nyata."
        },
        down: {
          label: "Turun",
          text:
            "Fill lebih jarang, margin per fill lebih tebal. Kalau terlalu rendah, ask tidak pernah menyentuh ceiling."
        }
      },
      why: [
        "6 desimal adalah presisi harga marketplace. Angka yang lebih halus ditolak validasi.",
        "Batas 1.000.000 RLT adalah pengaman salah ketik, bukan rekomendasi harga wajar.",
        "Ceiling dicek terhadap ask termurah saja. Listing murah di level yang lebih dalam tidak bisa menyelamatkan frame.",
        "Ask tepat di ceiling tetap lolos; toleransinya 1e-9, bukan pembulatan."
      ],
      example: "target 0,012 · ask 0,0115 · qty 50 → keluar 0,575 RLT, profit tercatat 0,025 RLT.",
    },
    autoPrice: {
      meta: "opsional · default mati",
      whyTitle: "Kenapa default-nya begini",
      summary: "Mengganti ceiling tetap dengan level × (1 − diskon / 100), dibatasi cap.",
      effects: {
        on: {
          label: "Aktif",
          text:
            "Ceiling ikut level yang dilacak. Cocok saat level bergerak dan kamu tidak mau mengedit target manual. Tanpa cap, level naik berarti ceiling ikut naik."
        },
        off: {
          label: "Mati",
          text:
            "Ceiling tetap targetPrice. Lebih gampang diaudit dan tidak ikut panik pasar, tapi target jadi basi saat level bergeser."
        }
      },
      why: [
        "targetPrice tetap wajib karena dipakai sebagai fallback sampai level pertama terbentuk.",
        "Level yang dipakai bukan ask mentah: harus lolos dwell 5 detik, median 15 detik, lalu EMA 20 detik.",
        "Saat aktif, ask dibandingkan dengan ceiling turunan, bukan targetPrice.",
        "Default mati supaya target lama tidak berubah perilaku; menyalakannya harus keputusan sadar."
      ],
      example: "level 0,200 · diskon 40 % → ceiling 0,120 RLT.",
      link: "Lihat cara level dipilih",
    },
    autoPriceDiscountPct: {
      meta: "wajib saat auto aktif · 0–90 % · maks 2 desimal · default 40",
      summary: "Seberapa jauh di bawah level bot menunggu.",
      effects: {
        up: {
          label: "Naik",
          text:
            "Ceiling lebih dalam. Fill lebih jarang, tapi harga masuk biasanya lebih bagus. Di atas 55 % peluangnya sudah tipis."
        },
        down: {
          label: "Turun",
          text:
            "Ceiling mendekati level. Fill lebih sering, margin tipis, dan kamu sering membeli di harga pasar normal."
        }
      },
      why: [
        "0 % berarti boleh beli tepat di level. 90 % menyisakan 10 % dari level, jadi ceiling tidak pernah nol.",
        "Default 40 % cuma titik awal. Angka yang pas mengikuti koreksi biasa item, bukan angka bulat.",
        "Diskon adalah pemicu, bukan margin yang dijanjikan. Fill tepat di ceiling menghasilkan profit tercatat 0."
      ],
      example: "level 0,014 · diskon 20 % → ceiling 0,0112 RLT.",
    },
    autoPriceCap: {
      meta: "opsional · > 0 · 0 atau kosong = tanpa cap",
      summary: "Batas keras yang tidak boleh dilewati ceiling saat level melonjak.",
      effects: {
        up: {
          label: "Naik",
          text:
            "Ceiling boleh ikut naik lebih tinggi. Fill lebih mudah, tapi risiko membayar kemahalan ikut naik."
        },
        down: {
          label: "Turun",
          text:
            "Batas bayar lebih ketat. Bot bisa berhenti beli walaupun diskon terhadap level terlihat besar."
        }
      },
      why: [
        "Rumusnya ceiling = min(level × (1 − diskon / 100), cap). Cap hanya bisa menurunkan ceiling.",
        "Pasang cap di harga yang masih kamu anggap wajar, bukan di harga pasar hari ini.",
        "0 atau kosong berarti tanpa cap. Ini sah, tapi level yang menentukan batas atas."
      ],
      example: "level 0,200 · diskon 40 % → 0,120; cap 0,100 → ceiling 0,100.",
    },
    minMarketPrice: {
      meta: "opsional · > 0 · 0 atau kosong = tanpa floor",
      summary: "Level pasar terendah yang masih boleh dibeli; rem saat pasar jatuh.",
      effects: {
        up: {
          label: "Naik",
          text:
            "Bot cepat berhenti saat pasar turun. Lebih aman dari pisau jatuh, tapi kamu melewatkan crash yang dalam."
        },
        down: {
          label: "Turun",
          text:
            "Bot baru berhenti saat pasar jatuh jauh. Bisa jadi kamu tetap membeli di tren turun."
        }
      },
      why: [
        "Yang dibandingkan adalah level pasar yang dilacak: auto level saat auto aktif, close menit saat tidak. Bait listing termurah tidak memicu floor.",
        "Berhenti hanya kalau level < floor. Level tepat di floor masih boleh beli.",
        "Floor bukan stop loss: tidak menjual stok, tidak membatalkan order, hanya menahan order baru."
      ],
      example: "floor 0,008 · level 0,0079 → skip; level 0,008 → masih boleh.",
    }
  },
  plates: {
    formPrice: {
      label: "PLATE 02 · FORM HARGA",
      alt:
        "Potongan form Edit target: kotak Live market dengan harga pasar, min price, dan max price; field Target price berisi 0,014; field Min market price berisi 0,008.",
      caption:
        "Form Edit target dengan sesi MOCK. Live market hanya konteks dari feed; dua field di bawahnya yang mengubah keputusan. Diskon dan cap auto ada di form yang sama, beberapa baris lebih bawah.",
      pins: {
        liveMarket: {
          label: "LIVE MARKET",
          text:
            "Ask termurah dan band harga yang diizinkan marketplace. Bukan input: pakai angka ini untuk menilai apakah targetPrice dan floor masih masuk akal."
        },
        targetPrice: {
          label: "TARGET PRICE (RLT)",
          text:
            "Harga tertinggi per unit yang boleh dibayar. Listing di atas angka ini di-skip, berapa pun stoknya."
        },
        minMarketPrice: {
          label: "MIN MARKET PRICE (RLT)",
          text:
            "Floor. Order baru berhenti kalau level pasar tercatat turun di bawah angka ini. Kosong atau 0 berarti tanpa floor."
        }
      }
    }
  }
};
