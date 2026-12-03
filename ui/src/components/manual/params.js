/**
 * Parameter target, ditulis sebagai lembar keputusan.
 *
 * Tiap field menjawab tiga hal: apa pekerjaannya, apa yang berubah kalau
 * angkanya dinaikkan atau diturunkan, dan kenapa batas atau default-nya
 * sebesar itu. `lab` adalah angka contoh yang bisa langsung dibuka di
 * kalkulator untuk melihat dampaknya.
 */
export const PRICE_PARAMS = [
  {
    id: "targetPrice",
    name: "targetPrice",
    meta: "wajib · > 0 · ≤ 1.000.000 RLT · maks 6 desimal",
    tags: ["HARGA", "WAJIB"],
    summary: "Batas bayar tertinggi per unit, sekaligus acuan profit yang dicatat.",
    effects: [
      {
        label: "Naik",
        direction: "up",
        text: "Bot lebih sering beli, tapi harga masuk lebih tinggi dan margin per fill tipis. Profit tercatat ikut naik karena acuannya naik, jadi belum tentu untung nyata."
      },
      {
        label: "Turun",
        direction: "down",
        text: "Fill lebih jarang, margin per fill lebih tebal. Kalau terlalu rendah, ask tidak pernah menyentuh ceiling."
      }
    ],
    why: [
      "6 desimal adalah presisi harga marketplace. Angka yang lebih halus ditolak validasi.",
      "Batas 1.000.000 RLT adalah pengaman salah ketik, bukan rekomendasi harga wajar.",
      "Ceiling dicek terhadap ask termurah saja. Listing murah di level yang lebih dalam tidak bisa menyelamatkan frame.",
      "Ask tepat di ceiling tetap lolos; toleransinya 1e-9, bukan pembulatan."
    ],
    example: "target 0,012 · ask 0,0115 · qty 50 → keluar 0,575 RLT, profit tercatat 0,025 RLT.",
    lab: { autoPrice: false, targetPrice: 0.012, unitPrice: 0.0115, available: 60 }
  },
  {
    id: "autoPrice",
    name: "autoPrice",
    meta: "opsional · default mati",
    tags: ["HARGA", "OTOMATIS"],
    whyTitle: "Kenapa default-nya begini",
    summary: "Mengganti ceiling tetap dengan level × (1 − diskon), dibatasi cap.",
    effects: [
      {
        label: "Aktif",
        direction: "on",
        text: "Ceiling ikut level yang dilacak. Cocok saat level bergerak dan kamu tidak mau mengedit target manual. Tanpa cap, level naik berarti ceiling ikut naik."
      },
      {
        label: "Mati",
        direction: "off",
        text: "Ceiling tetap targetPrice. Lebih gampang diaudit dan tidak ikut panik pasar, tapi target jadi basi saat level bergeser."
      }
    ],
    why: [
      "targetPrice tetap wajib karena dipakai sebagai fallback sampai level pertama terbentuk.",
      "Level yang dipakai bukan ask mentah: harus lolos dwell 5 detik, median 15 detik, lalu EMA 20 detik.",
      "Saat aktif, ask dibandingkan dengan ceiling turunan, bukan targetPrice.",
      "Default mati supaya target lama tidak berubah perilaku; menyalakannya harus keputusan sadar."
    ],
    example: "level 0,200 · diskon 40 % → ceiling 0,120 RLT.",
    link: { page: "auto", label: "Lihat cara level dipilih" },
    lab: { autoPrice: true, targetPrice: 0.2, level: 0.2, autoPriceDiscountPct: 40, unitPrice: 0.12, available: 60 }
  },
  {
    id: "autoPriceDiscountPct",
    name: "autoPriceDiscountPct",
    meta: "wajib saat auto aktif · 0–90 % · maks 2 desimal · default 40",
    tags: ["HARGA", "DISKON"],
    summary: "Seberapa jauh di bawah level bot menunggu.",
    effects: [
      {
        label: "Naik",
        direction: "up",
        text: "Ceiling lebih dalam. Fill lebih jarang, tapi harga masuk biasanya lebih bagus. Di atas 55 % peluangnya sudah tipis."
      },
      {
        label: "Turun",
        direction: "down",
        text: "Ceiling mendekati level. Fill lebih sering, margin tipis, dan kamu sering membeli di harga pasar normal."
      }
    ],
    why: [
      "0 % berarti boleh beli tepat di level. 90 % menyisakan 10 % dari level, jadi ceiling tidak pernah nol.",
      "Default 40 % cuma titik awal. Angka yang pas mengikuti koreksi biasa item, bukan angka bulat.",
      "Diskon adalah pemicu, bukan margin yang dijanjikan. Fill tepat di ceiling menghasilkan profit tercatat 0."
    ],
    example: "level 0,014 · diskon 20 % → ceiling 0,0112 RLT.",
    lab: { autoPrice: true, targetPrice: 0.2, level: 0.2, autoPriceDiscountPct: 40, unitPrice: 0.11, available: 60 }
  },
  {
    id: "autoPriceCap",
    name: "autoPriceCap",
    meta: "opsional · > 0 · 0 atau kosong = tanpa cap",
    tags: ["HARGA", "PENGAMAN"],
    summary: "Batas keras yang tidak boleh dilewati ceiling saat level melonjak.",
    effects: [
      {
        label: "Naik",
        direction: "up",
        text: "Ceiling boleh ikut naik lebih tinggi. Fill lebih mudah, tapi risiko membayar kemahalan ikut naik."
      },
      {
        label: "Turun",
        direction: "down",
        text: "Batas bayar lebih ketat. Bot bisa berhenti beli walaupun diskon terhadap level terlihat besar."
      }
    ],
    why: [
      "Rumusnya ceiling = min(level × (1 − diskon), cap). Cap hanya bisa menurunkan ceiling.",
      "Pasang cap di harga yang masih kamu anggap wajar, bukan di harga pasar hari ini.",
      "0 atau kosong berarti tanpa cap. Ini sah, tapi level yang menentukan batas atas."
    ],
    example: "level 0,200 · diskon 40 % → 0,120; cap 0,100 → ceiling 0,100.",
    lab: { autoPrice: true, targetPrice: 0.2, level: 0.2, autoPriceDiscountPct: 40, autoPriceCap: 0.1, unitPrice: 0.11, available: 60 }
  },
  {
    id: "minMarketPrice",
    name: "minMarketPrice",
    meta: "opsional · > 0 · 0 atau kosong = tanpa floor",
    tags: ["RISIKO", "FLOOR"],
    summary: "Level pasar terendah yang masih boleh dibeli; rem saat pasar jatuh.",
    effects: [
      {
        label: "Naik",
        direction: "up",
        text: "Bot cepat berhenti saat pasar turun. Lebih aman dari pisau jatuh, tapi kamu melewatkan crash yang dalam."
      },
      {
        label: "Turun",
        direction: "down",
        text: "Bot baru berhenti saat pasar jatuh jauh. Bisa jadi kamu tetap membeli di tren turun."
      }
    ],
    why: [
      "Yang dibandingkan adalah level pasar yang dilacak: auto level saat auto aktif, close menit saat tidak. Bait listing termurah tidak memicu floor.",
      "Berhenti hanya kalau level < floor. Level tepat di floor masih boleh beli.",
      "Floor bukan stop loss: tidak menjual stok, tidak membatalkan order, hanya menahan order baru."
    ],
    example: "floor 0,008 · level 0,0079 → skip; level 0,008 → masih boleh.",
    lab: { minMarketPrice: 0.005, level: 0.0049, unitPrice: 0.01, available: 60 }
  }
];

export const QTY_PARAMS = [
  {
    id: "desiredQty",
    name: "desiredQty",
    meta: "wajib · 1–10.000",
    tags: ["QTY", "WAJIB"],
    summary: "Qty dasar per order. Bukan target harian, total belanja, atau batas saldo.",
    effects: [
      {
        label: "Naik",
        direction: "up",
        text: "Modal per order naik dan order lebih gemuk. Risiko partial juga naik kalau buku tidak sedalam itu."
      },
      {
        label: "Turun",
        direction: "down",
        text: "Order lebih kecil dan lebih mudah full fill, tapi butuh lebih banyak order untuk mengumpulkan stok."
      }
    ],
    why: [
      "Kalau stok ≥ desired, bot minta desired. Kalau stok di bawahnya, partial mengambil semua stok, bukan desired.",
      "Qty akhir selalu dipotong ke stok yang ada dan 10.000. Batas 10.000 adalah clamp keras yang mencegah satu salah ketik meminta unit dalam jumlah ekstrem.",
      "Angka ini tidak membatasi total belanja harian. Setiap sinyal bisa menjadi order baru selama gate mengizinkan."
    ],
    example: "desired 50 · stok 60 → beli 50.",
    lab: { desiredQty: 50, available: 60 }
  },
  {
    id: "highStockThreshold",
    name: "highStockThreshold",
    meta: "wajib · ≥ desiredQty · maks 1.000.000",
    tags: ["QTY", "DOUBLING"],
    summary: "Ambang stok yang memicu qty dua kali lipat.",
    effects: [
      {
        label: "Naik",
        direction: "up",
        text: "Doubling jarang aktif. Exposure lebih kecil, tapi buku tebal bisa terlewat."
      },
      {
        label: "Turun",
        direction: "down",
        text: "Doubling lebih sering, jadi satu sinyal bisa memakai dua kali modal. Pastikan kamu siap."
      }
    ],
    why: [
      "Pemicunya stok ≥ threshold. Bukan 2 × threshold dan bukan 2 × stok.",
      "Qty tetap dipotong ke stok dan 10.000. Contoh: threshold 60, stok 70 → minta 100, jadi 70.",
      "Threshold = desired membuat doubling aktif setiap kali order normal bisa jalan.",
      "Kalau tidak mau doubling, set ke 1.000.000. Batas atasnya memang untuk mematikan fitur."
    ],
    example: "desired 50 · high 100 · stok 120 → beli 100.",
    lab: { desiredQty: 50, highStockThreshold: 60, available: 70 }
  },
  {
    id: "minAcceptableQty",
    name: "minAcceptableQty",
    meta: "wajib · 1–desiredQty",
    tags: ["QTY", "PARTIAL"],
    summary: "Batas bawah untuk membeli sisa stok secara partial.",
    effects: [
      {
        label: "Naik",
        direction: "up",
        text: "Partial kecil di-skip. Order lebih rapi, tapi fill lebih sedikit."
      },
      {
        label: "Turun",
        direction: "down",
        text: "Lebih banyak partial kecil. Stok lebih cepat terkumpul, tapi slot cooldown dan rate cepat habis."
      }
    ],
    why: [
      "Hanya dievaluasi saat stok < desiredQty.",
      "Kalau lolos, bot membeli seluruh stok yang ada, bukan sejumlah minimum.",
      "Set ke desiredQty sama dengan mematikan partial tanpa mengubah allowPartialOrder."
    ],
    example: "min 10 · stok 12 · desired 50 → beli 12.",
    lab: { available: 4, minAcceptableQty: 5 }
  },
  {
    id: "allowPartialOrder",
    name: "allowPartialOrder",
    meta: "opsional · default true",
    tags: ["QTY", "PARTIAL"],
    whyTitle: "Kenapa default-nya begini",
    summary: "Izin membeli di bawah desiredQty.",
    effects: [
      {
        label: "Aktif",
        direction: "on",
        text: "Bisa membeli sisa stok di atas min. Lebih banyak fill, tapi lebih banyak order kecil."
      },
      {
        label: "Mati",
        direction: "off",
        text: "Hanya lot penuh. Lebih rapi, tapi fill lebih jarang dan minAcceptableQty tidak dipakai."
      }
    ],
    why: [
      "Kalau false, setiap stok < desired langsung skip, berapa pun minAcceptableQty.",
      "Partial tetap memakai satu slot cooldown dan satu slot rate. Sepuluh partial kecil bisa menghabiskan jatah satu fill besar.",
      "Default true karena stok termurah sering lebih tipis dari desired."
    ],
    example: "desired 50 · stok 40 · partial aktif → beli 40; partial mati → skip.",
    lab: { allowPartialOrder: false, available: 40, minAcceptableQty: 1 }
  },
  {
    id: "maxSpendPerFill",
    name: "maxSpendPerFill",
    meta: "turunan · tidak disimpan · tidak dikirim",
    tags: ["TURUNAN", "MODAL"],
    summary: "Perkiraan modal terburuk per fill: ceiling efektif × desired × 2 × (1 + markup/100).",
    effects: [
      {
        label: "Naik",
        direction: "up",
        text: "Saldo yang harus disiapkan naik. Bisa terjadi kalau ceiling, desired, atau markup naik."
      },
      {
        label: "Turun",
        direction: "down",
        text: "Modal per fill lebih kecil, tapi fill bisa lebih sering kalau qty ikut kecil."
      }
    ],
    why: [
      "Faktor 2 selalu ikut, walaupun doubling tidak aktif hari ini. Ini kasus terburuk, bukan rata-rata.",
      "Ini bukan limit yang ditegakkan bot. Worker tidak memeriksa saldo sebelum order.",
      "Kalau saldo kurang, marketplace bisa menolak dan target masuk backoff."
    ],
    example: "ceiling 0,012 · desired 50 · markup 10 % → 1,32 RLT.",
    saran: "Siapkan saldo di atas angka ini, bukan pas-pasan.",
    lab: { targetPrice: 0.012, desiredQty: 50, markupPct: 10 }
  }
];

export const ITEM_PARAMS = [
  {
    id: "itemId",
    name: "itemId",
    meta: "wajib · 6–64 karakter · ID atau URL",
    tags: ["ITEM", "WAJIB"],
    summary: "Item yang diburu. Keputusan bisnis pertama: item tidak likuid membuat parameter lain tidak berguna.",
    whyTitle: "Kenapa aturannya begini",
    effects: [
      {
        label: "Likuid",
        direction: "on",
        text: "Ada beberapa penjual dan frame sering muncul. Level lebih bisa dipercaya dan fill lebih mungkin."
      },
      {
        label: "Tipis",
        direction: "off",
        text: "Satu listing bisa menggerakkan seluruh level. Harga wajar kamu sebenarnya cuma menebak niat satu penjual."
      }
    ],
    why: [
      "6–64 karakter dari huruf, angka, strip, atau garis bawah. URL marketplace juga diterima; ID diambil dari segmen path terakhir.",
      "Satu ID hanya boleh sekali di daftar target. Pencocokan frame tidak peduli huruf besar atau kecil.",
      "Item yang tidak pernah muncul di frame tidak akan pernah menghasilkan order, sebaik apa pun angkanya."
    ],
    example: "6571aa39ca8bfef34adcd9e9"
  },
  {
    id: "label",
    name: "label",
    meta: "opsional · otomatis · maks 48 karakter",
    tags: ["TAMPILAN"],
    summary: "Nama untuk kamu sendiri. Membantu audit, tidak mengubah order.",
    whyTitle: "Kenapa batasnya begini",
    why: [
      "Biasanya diisi otomatis dari rarity dan nama item.",
      "Dipakai untuk tampilan, loot log, dan pencarian. Tidak memengaruhi pencocokan atau harga."
    ],
    example: "“Uncommon Green Screen of Death”"
  },
  {
    id: "itemType",
    name: "itemType",
    meta: "opsional · default mutation_component",
    tags: ["TEKNIS"],
    summary: "Dipakai saat lookup item-info dan mengirim purchase. Bukan kondisi beli.",
    whyTitle: "Kenapa begini",
    why: [
      "Resolver mencoba mutation_component, miner, rack, battery sampai item ditemukan.",
      "Kalau frame membawa tipe yang berbeda, worker menyimpannya untuk purchase berikutnya.",
      "Salah tipe umumnya hanya membuat lookup lebih lambat, bukan harga salah."
    ],
    example: "miner, rack, battery, mutation_component"
  },
  {
    id: "rarityColor",
    name: "rarityColor",
    meta: "opsional · hex 6 digit",
    tags: ["TAMPILAN"],
    summary: "Warna kartu. Murni kosmetik.",
    whyTitle: "Kenapa begini",
    why: [
      "Diambil otomatis dari item-info.",
      "Tidak memengaruhi pencocokan, planning, atau order."
    ],
    example: "ff6bcb"
  },
  {
    id: "active",
    name: "active",
    meta: "opsional · default true",
    tags: ["KONTROL", "ARM"],
    summary: "Saklar per target. Mematikan target tanpa menghapus data atau histori.",
    whyTitle: "Kenapa default-nya begini",
    effects: [
      {
        label: "Aktif",
        direction: "on",
        text: "Target ikut planning selama mode mengizinkan."
      },
      {
        label: "Mati",
        direction: "off",
        text: "Target dilewati sebelum harga dan stok dibaca."
      }
    ],
    why: [
      "Default true supaya target baru langsung ikut planning; mematikannya adalah aksi eksplisit.",
      "Mode off menghentikan semua target lebih dulu, termasuk yang aktif.",
      "Disarm tidak menghapus histori profit. Data dan laporan tetap ada.",
      "Pakai saklar ini untuk pause satu item tanpa menghentikan operasi lain."
    ],
    example: "Target off tetap menampilkan data pasar, tapi tidak pernah membeli.",
    lab: { active: false }
  }
];
