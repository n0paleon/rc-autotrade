/**
 * Annotated screenshots for the field manual.
 *
 * Every plate is a real capture of the deck in MOCK mode, cropped to the one
 * region its page is talking about. `width`/`height` are the CSS pixels of the
 * crop; the committed files are 2× captures, so they stay sharp on a retina
 * screen and in the full-size dialog. Coordinates, widths and heights of pins
 * and highlight boxes are percentages of that crop.
 *
 * The captures come from .qa/browser/capture-manual-plates.mjs, which also
 * prints the geometry used below. Regenerate the images and the coordinates
 * together whenever the deck layout changes.
 */
export const SHOTS = {
  loot: {
    id: "loot",
    size: "wide",
    label: "PLATE 01 · LOOT LOG",
    src: "/manual/plates/loot-log.png",
    width: 992,
    height: 208,
    alt: "Empat baris loot log dari sesi MOCK: waktu, item, jumlah terkirim, sisa stok, unit, total, target, profit, dan margin.",
    caption:
      "Empat baris terakhir loot log. Satu baris adalah satu fill: unit × qty = total, sedangkan profit dan margin dihitung terhadap target yang berlaku saat order dikirim. Angka pasar di sini berasal dari MOCK.",
    pins: [
      {
        label: "UNIT",
        text: "Harga rata-rata per unit yang benar-benar dibayar. Markup bisa membuat angka ini sedikit di atas ask yang memicu order.",
        x: 43.58,
        y: 9.67,
        box: { x: 36.89, y: 0.96, w: 9.09, h: 99.04 }
      },
      {
        label: "TARGET",
        text: "Ceiling yang dipakai saat frame order dievaluasi. Profit dan margin di baris ini dihitung dari angka ini, bukan dari harga jual.",
        x: 61.75,
        y: 9.67,
        box: { x: 55.07, y: 0.96, w: 9.09, h: 99.04 }
      },
      {
        label: "PROFIT",
        text: "(target − unit) × qty. Inilah nilai yang dipersistenkan sebagai profit all time di kartu target.",
        x: 71.74,
        y: 9.67,
        box: { x: 64.15, y: 0.96, w: 9.99, h: 99.04 }
      },
      {
        label: "MARGIN",
        text: "(target − unit) ÷ target. Margin terhadap ceiling, bukan terhadap level pasar; dua persentase itu menjawab pertanyaan berbeda.",
        x: 80.6,
        y: 9.67,
        box: { x: 74.14, y: 0.96, w: 7.53, h: 99.04 }
      }
    ]
  },

  formPrice: {
    id: "formPrice",
    size: "portrait",
    label: "PLATE 02 · FORM HARGA",
    src: "/manual/plates/target-form-price.png",
    width: 508,
    height: 350,
    alt: "Potongan form Edit target: kotak Live market dengan harga pasar, min price, dan max price; field Target price berisi 0,014; field Min market price berisi 0,008.",
    caption:
      "Form Edit target dengan sesi MOCK. Live market hanya konteks dari feed; dua field di bawahnya yang mengubah keputusan. Diskon dan cap auto ada di form yang sama, beberapa baris lebih bawah.",
    pins: [
      {
        label: "LIVE MARKET",
        text: "Ask termurah dan band harga yang diizinkan marketplace. Bukan input: pakai angka ini untuk menilai apakah targetPrice dan floor masih masuk akal.",
        x: 2.6,
        y: 23.1,
        box: { x: 3.94, y: 3.43, w: 92.13, h: 39.35 }
      },
      {
        label: "TARGET PRICE (RLT)",
        text: "Harga tertinggi per unit yang boleh dibayar. Listing di atas angka ini di-skip, berapa pun stoknya.",
        x: 46,
        y: 59,
        box: { x: 3.94, y: 53.35, w: 44.49, h: 11.32 }
      },
      {
        label: "MIN MARKET PRICE (RLT)",
        text: "Floor. Order baru berhenti kalau level pasar tercatat turun di bawah angka ini. Kosong atau 0 berarti tanpa floor.",
        x: 93.9,
        y: 59,
        box: { x: 51.57, y: 53.35, w: 44.49, h: 11.32 }
      }
    ]
  },

  cardAuto: {
    id: "cardAuto",
    size: "standard",
    label: "PLATE 03 · CEILING AUTO",
    src: "/manual/plates/card-auto.png",
    width: 438,
    height: 113,
    alt: "Blok market dan target di kartu NEON SHARD: harga market, chip AUTO -20%, ceiling hasil hitungan, lalu baris LEVEL, BASE, dan MIN.",
    caption:
      "Mode auto di kartu target. Level yang sudah matang dan diskon dari form menghasilkan ceiling di bawah LEVEL; selama ask termurah masih di atas ceiling, bot hanya menunggu. Angka di layar berasal dari MOCK.",
    pins: [
      {
        label: "AUTO −DISKON",
        text: "Penanda aturan yang sedang berlaku: ceiling = level × (1 − diskon). Persentasenya diambil dari form target, dan bisa diubah di sana.",
        x: 74.2,
        y: 22.44,
        box: { x: 76.87, y: 12.37, w: 19.02, h: 20.14 }
      },
      {
        label: "CEILING",
        text: "Harga tertinggi yang boleh dibayar saat ini. Ini bukan targetPrice tersimpan; field itu berperan sebagai BASE saat level belum diketahui.",
        x: 90,
        y: 43.12,
        box: { x: 52.74, y: 34.28, w: 21.92, h: 17.67 }
      },
      {
        label: "LEVEL · BASE · MIN",
        text: "LEVEL adalah pasar yang sudah matang (bukan ask mentah), BASE adalah targetPrice manual, dan MIN adalah floor opsional. Bandingkan ceiling dengan LEVEL: jarak itulah yang sedang ditunggu.",
        x: 73.2,
        y: 81.6,
        box: { x: 52.74, y: 58.3, w: 40.94, h: 31.1 }
      }
    ]
  },

  formQty: {
    id: "formQty",
    size: "portrait",
    label: "PLATE 04 · FIELD QTY",
    src: "/manual/plates/target-form-qty.png",
    width: 508,
    height: 273,
    alt: "Potongan form Edit target: field Desired qty, High stock threshold, Min acceptable qty, dan keluaran Max spend per fill.",
    caption:
      "Empat angka ukuran order di form yang sama. MAX SPEND PER FILL bukan input: nilainya mengikuti ceiling efektif × 2 × desiredQty, plus markup yang aktif.",
    pins: [
      {
        label: "DESIRED QTY",
        text: "Ukuran order normal. Saat stok mencapai angka ini, qty = desiredQty; kalau buku lebih tipis, qty dipotong stok.",
        x: 46,
        y: 19.3,
        box: { x: 3.94, y: 12.08, w: 44.49, h: 14.49 }
      },
      {
        label: "HIGH STOCK THRESHOLD",
        text: "Saat stok mencapai angka ini, order diminta 2 × desiredQty lalu dipotong stok. Naikkan untuk jarang menggandakan.",
        x: 93.9,
        y: 19.3,
        box: { x: 51.57, y: 12.08, w: 44.49, h: 14.49 }
      },
      {
        label: "MIN ACCEPTABLE QTY",
        text: "Partial di bawah angka ini di-skip. Stok 4 dengan min 5 tidak dibeli; partial aktif pun tetap tunduk pada batas ini.",
        x: 46,
        y: 65,
        box: { x: 3.94, y: 57.77, w: 44.49, h: 14.49 }
      },
      {
        label: "MAX SPEND PER FILL",
        text: "Modal terburuk satu fill: ceiling efektif × 2 × desiredQty, plus markup. Siapkan saldo di atas angka ini, bukan di atas target × desiredQty.",
        x: 93.9,
        y: 65,
        box: { x: 51.57, y: 57.77, w: 44.49, h: 14.64 }
      }
    ]
  },

  cardItem: {
    id: "cardItem",
    size: "standard",
    label: "PLATE 05 · KEPALA KARTU",
    src: "/manual/plates/card-item.png",
    width: 468,
    height: 82,
    alt: "Kepala kartu target NEON SHARD: avatar, label, badge type PARTS, ID 6571aa…d9e9, chip HUNT, dan saklar arm yang menyala.",
    caption:
      "Kepala kartu target. Label dan warna avatar hanya kosmetik; yang mengubah keputusan beli adalah itemId, active, serta field harga dan qty di form.",
    pins: [
      {
        label: "ITEM ID",
        text: "Identitas yang dipakai lookup item-info dan payload purchase. label di atasnya hanya tampilan; salin ID lewat tombol ini.",
        x: 52.6,
        y: 59.63,
        box: { x: 30.52, y: 43.04, w: 20.34, h: 33.16 }
      },
      {
        label: "STATE CHIP",
        text: "Keadaan runtime, bukan input. HUNT berarti target di-arm dan engine sedang mengawasi frame pasar untuk item ini.",
        x: 83.9,
        y: 34.15,
        box: { x: 85.33, y: 19.51, w: 11.25, h: 29.27 }
      },
      {
        label: "ARM TOGGLE",
        text: "Saklar active per target. Matikan untuk menghentikan satu item tanpa menghapus histori atau menghentikan seluruh deck.",
        x: 84.6,
        y: 70.73,
        box: { x: 86.32, y: 48.78, w: 11.97, h: 43.9 }
      }
    ]
  },

  config: {
    id: "config",
    size: "compact",
    label: "PLATE 06 · PANEL CONFIG",
    src: "/manual/plates/config-fields.png",
    width: 378,
    height: 553,
    alt: "Panel Runtime config dengan order cooldown 200 ms, max orders 60 per menit, total price markup 10%, tombol simpan, dan menu trading mode bertuliskan SHADOW.",
    caption:
      "Panel CONFIG dengan sesi MOCK dalam mode shadow. Angka di layar adalah contoh untuk artikel ini: worker baru selalu mulai di shadow, dan restore backup juga tidak membawa mode.",
    pins: [
      {
        label: "ORDER COOLDOWN",
        text: "Jeda minimum setelah satu order, 50–60.000 ms. Rem pertama adalah waktu, bukan jumlah.",
        x: 3.4,
        y: 18.23,
        box: { x: 4.23, y: 14.65, w: 91.01, h: 7.16 }
      },
      {
        label: "MAX ORDERS / MIN",
        text: "Batas jumlah order dalam jendela 60 detik, 1–600. Rem kedua adalah laju; yang lebih ketat dari keduanya yang berlaku.",
        x: 3.4,
        y: 36.26,
        box: { x: 4.23, y: 32.68, w: 91.01, h: 7.16 }
      },
      {
        label: "TOTAL PRICE MARKUP (%)",
        text: "Hanya melonggarkan batas totalPrice agar fill lebih mungkin penuh. Plan, qty, dan ceiling tidak berubah; preview di bawah field menunjukkan hasilnya.",
        x: 3.4,
        y: 54.29,
        box: { x: 4.23, y: 50.71, w: 91.01, h: 7.16 }
      },
      {
        label: "TRADING MODE",
        text: "Off berhenti tanpa biaya, shadow menghitung tanpa mengirim order, live membelanjakan RLT. Ini saklar global, bukan per target.",
        x: 3.4,
        y: 95.12,
        box: { x: 4.23, y: 92.23, w: 91.01, h: 5.79 }
      }
    ]
  }
};
