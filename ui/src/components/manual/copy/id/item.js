/**
 * Page 05 — item identity, cosmetic fields, the arm switch, and the card-head plate.
 */
export default {
  pages: {
    item: {
      title: "Item, label, dan saklar",
      lede:
        "Hanya itemId dan active yang mengubah keputusan beli. Sisanya membantu kamu membaca deck, bukan mengubah harga.",
      thesis:
        "Pilih item yang likuid dulu. Setelah item benar, label dan warna cuma kosmetik, sedangkan active adalah rem per target yang bisa kamu pakai tanpa menghapus histori.",
      card: {
        kicker: "DI KARTU TARGET",
        title: "Identitas dan saklar di kepala kartu"
      },
      fields: {
        kicker: "TAMPILAN & TEKNIS",
        title: "Tiga field yang tidak mengubah order",
        columns: ["Field", "Dipakai untuk", "Kalau salah"],
        rows: [
          [
            "label",
            "Nama di kartu, loot log, dan pencarian. Otomatis, maks 48 karakter.",
            "Order tetap jalan. Kamu cuma lebih sulit membaca hasil."
          ],
          [
            "itemType",
            "Lookup item-info dan payload purchase. Default mutation_component.",
            "Lookup lebih lambat. Frame yang membawa tipe benar akan mengoreksi."
          ],
          ["rarityColor", "Aksen warna kartu. Hex 6 digit dari item-info.", "Tidak ada dampak ke order."]
        ]
      },
      criteria: {
        kicker: "SELEKSI",
        title: "Kriteria item sebelum diburu",
        items: [
          "**Beberapa penjual.** Satu listing bukan pasar; itu cuma niat satu orang.",
          "**Frame cukup sering.** Item yang muncul sekali sehari sulit diuji dan sulit dijual lagi.",
          "**Buku cukup dalam.** Stok termurah biasanya 2 unit akan membuat desired 50 selalu partial.",
          "**Spread wajar.** Jarak beli-jual yang terlalu lebar membuat harga wajar sulit dipercaya.",
          "**Bukan harga pump.** Harga yang naik karena ramai dibicarakan bukan harga wajar."
        ],
        note: {
          title: "Mode off mengalahkan active",
          body:
            "Target yang aktif tetap berhenti kalau mode trading off. Matikan saklar per target hanya kalau kamu ingin satu item berhenti tanpa menghentikan seluruh operasi."
        }
      }
    }
  },
  params: {
    itemId: {
      meta: "wajib · 6–64 karakter · ID atau URL",
      summary:
        "Item yang diburu. Keputusan bisnis pertama: item tidak likuid membuat parameter lain tidak berguna.",
      whyTitle: "Kenapa aturannya begini",
      effects: {
        on: {
          label: "Likuid",
          text:
            "Ada beberapa penjual dan frame sering muncul. Level lebih bisa dipercaya dan fill lebih mungkin."
        },
        off: {
          label: "Tipis",
          text:
            "Satu listing bisa menggerakkan seluruh level. Harga wajar kamu sebenarnya cuma menebak niat satu penjual."
        }
      },
      why: [
        "6–64 karakter dari huruf, angka, strip, atau garis bawah. URL marketplace juga diterima; ID diambil dari segmen path terakhir.",
        "Satu ID hanya boleh sekali di daftar target. Pencocokan frame tidak peduli huruf besar atau kecil.",
        "Item yang tidak pernah muncul di frame tidak akan pernah menghasilkan order, sebaik apa pun angkanya."
      ],
      example: "6571aa39ca8bfef34adcd9e9"
    },
    label: {
      meta: "opsional · otomatis · maks 48 karakter",
      summary: "Nama untuk kamu sendiri. Membantu audit, tidak mengubah order.",
      whyTitle: "Kenapa batasnya begini",
      why: [
        "Biasanya diisi otomatis dari rarity dan nama item.",
        "Dipakai untuk tampilan, loot log, dan pencarian. Tidak memengaruhi pencocokan atau harga."
      ],
      example: "“Uncommon Green Screen of Death”"
    },
    itemType: {
      meta: "opsional · default mutation_component",
      summary: "Dipakai saat lookup item-info dan mengirim purchase. Bukan kondisi beli.",
      whyTitle: "Kenapa begini",
      why: [
        "Resolver mencoba mutation_component, miner, rack, battery sampai item ditemukan.",
        "Kalau frame membawa tipe yang berbeda, worker menyimpannya untuk purchase berikutnya.",
        "Salah tipe umumnya hanya membuat lookup lebih lambat, bukan harga salah."
      ],
      example: "miner, rack, battery, mutation_component"
    },
    rarityColor: {
      meta: "opsional · hex 6 digit",
      summary: "Warna kartu. Murni kosmetik.",
      whyTitle: "Kenapa begini",
      why: [
        "Diambil otomatis dari item-info.",
        "Tidak memengaruhi pencocokan, planning, atau order."
      ],
      example: "ff6bcb"
    },
    active: {
      meta: "opsional · default true",
      summary: "Saklar per target. Mematikan target tanpa menghapus data atau histori.",
      whyTitle: "Kenapa default-nya begini",
      effects: {
        on: { label: "Aktif", text: "Target ikut planning selama mode mengizinkan." },
        off: { label: "Mati", text: "Target dilewati sebelum harga dan stok dibaca." }
      },
      why: [
        "Default true supaya target baru langsung ikut planning; mematikannya adalah aksi eksplisit.",
        "Mode off menghentikan semua target lebih dulu, termasuk yang aktif.",
        "Disarm tidak menghapus histori profit. Data dan laporan tetap ada.",
        "Pakai saklar ini untuk pause satu item tanpa menghentikan operasi lain."
      ],
      example: "Target off tetap menampilkan data pasar, tapi tidak pernah membeli.",
    }
  },
  plates: {
    cardItem: {
      label: "PLATE 05 · KEPALA KARTU",
      alt:
        "Kepala kartu target NEON SHARD: avatar, label, badge type PARTS, ID 6571aa…d9e9, chip HUNT, dan saklar arm yang menyala.",
      caption:
        "Kepala kartu target. Label dan warna avatar hanya kosmetik; yang mengubah keputusan beli adalah itemId, active, serta field harga dan qty di form.",
      pins: {
        itemId: {
          label: "ITEM ID",
          text:
            "Identitas yang dipakai lookup item-info dan payload purchase. label di atasnya hanya tampilan; salin ID lewat tombol ini."
        },
        state: {
          label: "STATE CHIP",
          text:
            "Keadaan runtime, bukan input. HUNT berarti target di-arm dan engine sedang mengawasi frame pasar untuk item ini."
        },
        arm: {
          label: "ARM TOGGLE",
          text:
            "Saklar active per target. Matikan untuk menghentikan satu item tanpa menghapus histori atau menghentikan seluruh deck."
        }
      }
    }
  }
};
