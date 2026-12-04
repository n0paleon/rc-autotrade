/**
 * Page 03 — auto price, the auto-price trace figure, and the auto ceiling plate.
 */
export default {
  pages: {
    auto: {
      title: "Cara auto price memilih level",
      lede:
        "Auto price tidak memakai ask termurah mentah. Ia membangun level yang sudah “matang”, lalu menurunkan ceiling dari level itu. Setiap jeda punya alasan.",
      thesis:
        "Satu tick murah adalah sinyal beli, bukan level baru. Level hanya bergerak setelah harga bertahan, dan crash baru dianggap perubahan level setelah 60 detik saat engine benar-benar bisa membeli.",
      mechanics: {
        kicker: "MEKANIK",
        title: "Empat angka, empat alasan",
        columns: ["Jeda", "Apa yang terjadi", "Kenapa angka ini"],
        rows: [
          [
            "5 detik",
            "Harga harus bertahan sebelum boleh masuk hitungan.",
            "p99 order round-trip di produksi sekitar 4 detik. Wick yang tidak sempat kamu beli tidak boleh menggeser level."
          ],
          [
            "15 detik",
            "Satu bucket diratakan dengan median berbobot waktu.",
            "Listing bait yang hanya muncul satu frame tidak punya bobot cukup untuk menjadi median."
          ],
          [
            "20 detik",
            "EMA level: makin lama jarak antar sampel, makin cepat level mengejar.",
            "Satu konstanta menangani item yang bergerak tiap detik sekaligus miner yang dikutip sekali semenit."
          ],
          [
            "60 detik",
            "Harga di bawah ceiling baru dianggap crash sungguhan.",
            "Kalau harga murah bertahan selama itu padahal engine bisa membeli, kemungkinan besar pasarnya memang bergerak."
          ]
        ]
      },
      formula: {
        name: "Ceiling auto",
        expression: "ceiling = level × (1 - diskon / 100)\nceiling = min(ceiling, cap)   kalau cap dipasang",
        note:
          "Level adalah hasil olahan di atas, bukan ask termurah. Cap hanya bisa menurunkan ceiling, tidak pernah menaikkannya.",
        example: "Level `0,014` dan diskon `20 %` → ceiling `0,0112` RLT."
      },
      card: {
        kicker: "DI KARTU TARGET",
        title: "Cara kartu menampilkan ceiling itu"
      },
      scenarios: {
        kicker: "SKENARIO",
        title: "Kalau begini, level-nya bagaimana",
        columns: ["Situasi", "Level", "Keputusan"],
        rows: [
          ["Listing nyasar satu tick di bawah ceiling", "Tidak berubah.", "Tetap sinyal beli. Ini yang ingin ditangkap."],
          [
            "Harga murah bertahan kurang dari 5 detik",
            "Tidak masuk median.",
            "Tidak ada order kecuali masih di bawah ceiling saat frame datang."
          ],
          ["Harga normal naik 20 %", "Mengikuti lewat EMA 20 detik.", "Ceiling ikut naik; cap menahan kalau dipasang."],
          ["Crash 50 % bertahan 5 detik", "Belum berubah.", "Kalau ask di bawah ceiling dan engine bisa bertindak, bot membeli."],
          [
            "Crash bertahan 60 detik saat engine bisa bertindak",
            "Turun ke harga crash.",
            "Ceiling ikut turun; ask lama bisa berubah jadi di atas ceiling dan berhenti beli."
          ],
          [
            "Crash 60 detik tapi engine sedang backoff",
            "Tetap di level lama.",
            "Regime tidak diterima sampai engine kembali bisa bertindak."
          ],
          ["Feed jarang, satu harga per menit", "Langsung mengejar harga baru.", "Normal untuk miner yang jarang muncul di frame."]
        ]
      },
      calibration: {
        kicker: "KALIBRASI",
        title: "Cara memilih diskon tanpa menebak",
        items: [
          "Tentukan level wajar dari harga yang sering muncul dalam 1–3 hari, bukan listing hari ini.",
          "Catat koreksi biasa dan koreksi dalam item itu. Kalau koreksi biasa 8 % dan dalam 18 %, diskon 10–12 % sering kena; 18–20 % lebih jarang.",
          "Pilih satu angka sesuai kesabaranmu, lalu uji di shadow beberapa hari.",
          "Geser 5–10 poin sekali ubah. Perubahan 30 poin hanya memberi kamu tebakan baru, bukan data pembanding."
        ],
        note: {
          title: "Default 40 % bukan angka suci",
          body:
            "Ia cuma titik awal aplikasi: cukup dalam untuk banyak item, tapi tetap punya peluang fill. Item dengan koreksi 8 % akan terasa lambat di 40 %; item liar bisa terasa terlalu dekat di 15 %."
        }
      }
    }
  },
  figures: {
    autoTrace: {
      chartAria: "Grafik harga: spike murah satu tick, lalu crash yang bertahan dan menurunkan level",
      highlightAria: "Sorotan {n}: {label}",
      yAxis: ["1,00", "0,60", "0,30"],
      levelLabel: "LEVEL 1,00",
      ceilingLabel: "CEILING 0,60",
      pins: {
        tick: {
          label: "1 tick di 0,50",
          text:
            "Ask menyentuh 0,50 RLT selama satu frame, lalu hilang. Karena 0,50 ≤ ceiling 0,60, ini sinyal beli, bukan sampel level."
        },
        buy: {
          label: "Zona beli",
          text:
            "Semua harga di bawah garis ceiling (0,60) boleh dibeli. Harga persis di ceiling juga lolos."
        },
        crash: {
          label: "Crash bertahan",
          text:
            "Ask bertahan di 0,50. Engine tidak bisa membelinya (cooldown, rate limit, stok habis) dan jendela regime 60 detik mulai berjalan."
        },
        level: {
          label: "Level ikut turun",
          text:
            "Setelah 60 detik, 0,50 diterima sebagai level baru. Ceiling menjadi 0,30, dan ask 0,50 sekarang di atas ceiling: berhenti membeli."
        }
      },
      caption:
        "Contoh dengan level 1,00 RLT dan diskon 40 % (ceiling 0,60). Skala waktu dan harga disederhanakan. Yang penting urutannya, bukan angka detiknya."
    }
  },
  plates: {
    cardAuto: {
      label: "PLATE 03 · CEILING AUTO",
      alt:
        "Blok market dan target di kartu NEON SHARD: harga market, chip AUTO -20%, ceiling hasil hitungan, lalu baris LEVEL, BASE, dan MIN.",
      caption:
        "Mode auto di kartu target. Level yang sudah matang dan diskon dari form menghasilkan ceiling di bawah LEVEL; selama ask termurah masih di atas ceiling, bot hanya menunggu. Angka di layar berasal dari MOCK.",
      pins: {
        auto: {
          label: "AUTO −DISKON",
          text:
            "Penanda aturan yang sedang berlaku: ceiling = level × (1 − diskon / 100). Persentasenya diambil dari form target, dan bisa diubah di sana."
        },
        ceiling: {
          label: "CEILING",
          text:
            "Harga tertinggi yang boleh dibayar saat ini. Ini bukan targetPrice tersimpan; field itu berperan sebagai BASE saat level belum diketahui."
        },
        level: {
          label: "LEVEL · BASE · MIN",
          text:
            "LEVEL adalah pasar yang sudah matang (bukan ask mentah), BASE adalah targetPrice manual, dan MIN adalah floor opsional. Bandingkan ceiling dengan LEVEL: jarak itulah yang sedang ditunggu."
        }
      }
    }
  }
};
