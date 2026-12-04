/**
 * Page 06 — runtime config (mode, pacing, markup) and the config panel plate.
 */
export default {
  pages: {
    config: {
      title: "Config dan markup",
      lede:
        "Config mengatur seberapa cepat bot bergerak dan seberapa jauh ia boleh membayar lebih. Target tetap yang menentukan apa yang dibeli.",
      thesis:
        "Off berhenti tanpa biaya, shadow berlatih dengan ritme yang sama seperti live, dan markup hanya memperlonggar batas total purchase — bukan mengubah qty atau keputusan.",
      panel: {
        kicker: "DI PANEL",
        title: "Empat kontrol ritme di panel CONFIG"
      },
      modes: {
        kicker: "MODE",
        title: "Mode menentukan apa yang boleh terjadi",
        columns: ["Mode", "Menghitung?", "Pakai cooldown?", "Kirim order?", "Catatan"],
        rows: [
          [
            "off",
            "Tidak",
            "Tidak",
            "Tidak",
            "Berhenti sebelum harga dan stok dibaca. Paling murah dan paling aman."
          ],
          ["shadow", "Ya", "Ya", "Tidak", "Ritme latihan dibuat sama dengan live supaya hasil uji tidak menipu."],
          [
            "live",
            "Ya",
            "Ya",
            "Ya",
            "Butuh sesi Rollercoin yang valid. Ini satu-satunya mode yang membelanjakan RLT."
          ]
        ],
        note: {
          title: "Default dan restore",
          body:
            "Database baru mulai di shadow. Backup tidak membawa mode, jadi worker yang dipulihkan selalu mulai dari shadow dan harus di-arm sendiri."
        }
      },
      pacing: {
        kicker: "PACING",
        title: "Dua rem yang bekerja bersamaan",
        formula: {
          name: "Laju order efektif",
          expression: "jarakEfektif = max(delayPerOrder, 60.000 / maxOrdersPerMinute)",
          note:
            "Delay adalah jeda minimum setelah satu order. Max orders adalah batas jumlah slot dalam jendela 60 detik. Batas yang lebih ketat menentukan laju rata-rata.",
          example:
            "Delay `200` ms dan batas `60` per menit → laju rata-rata `1` order/detik. Burst singkat masih mungkin sampai slot 60 detik habis."
        },
        paragraphs: [
          "Delay menerima 50–60.000 ms, dan max orders menerima 1–600 per menit. Batas bawah 50 ms mencegah bot membanjiri upstream; batas atas menjaga satu setelan salah ketik tidak membuat worker diam selamanya.",
          "Cooldown dan rate itu global, bukan per target. Kalau sepuluh target memberi sinyal di menit yang sama, mereka berebut slot yang sama."
        ],
        columns: ["Gaya", "Delay", "Max per menit", "Markup", "Kapan dipakai"],
        rows: [
          ["Belajar", "500 ms", "30", "0 %", "Satu target, qty kecil, mode shadow."],
          ["Normal", "200 ms", "60", "0–5 %", "Setelah fill shadow masuk akal dan kamu siap memantau."],
          ["Agresif", "50 ms", "150", "0–5 %, maks 10 %", "Item sangat likuid dan kamu paham risikonya."]
        ]
      },
      markup: {
        kicker: "TOTAL PRICE",
        title: "Markup: ruang untuk fill penuh, dengan harga",
        formula: {
          name: "Batas total purchase",
          expression: "totalPrice = roundMicro(hargaBeli × qty × (1 + markup / 100))",
          note:
            "Markup hanya menaikkan batas total yang boleh dibelanjakan marketplace. Plan, qty, dan ceiling tidak berubah.",
          example:
            "Total `1,000000` RLT dengan markup `10 %` dikirim sebagai batas `1,100000` RLT."
        },
        paragraphs: [
          "Tanpa markup, request dikirim persis sebesar harga kali qty. Kalau buku bergerak sedikit antara frame dan purchase, order bisa terisi sebagian. Markup memberi ruang supaya order lebih mungkin penuh.",
          "Jebakannya: marketplace boleh mengambil sisa unit dari level yang lebih mahal selama totalnya masih di bawah batas markup. Harga unit rata-rata bisa melewati ask yang memicu order, bahkan melewati target."
        ],
        columns: ["Markup", "Efek", "Cocok untuk"],
        rows: [
          [
            "0 %",
            "Request persis. Fill penuh lebih sulit saat buku tipis atau bergerak cepat.",
            "Belajar, item tipis, dan audit ketat."
          ],
          ["0–5 %", "Sedikit ruang untuk fill; overpay maksimal masih kecil.", "Item likuid dengan qty kecil."],
          ["5–10 %", "Fill lebih mudah, tapi harga unit bisa naik cukup jauh.", "Item sangat likuid yang tetap kamu pantau."],
          ["Di atas 10 %", "Izin membayar jauh di atas rencana.", "Hanya kalau kamu paham betul risikonya."]
        ],
        note: {
          title: "Kenapa default 0 %",
          body:
            "Upgrade tidak boleh diam-diam menaikkan batas bayar setiap order. Markup adalah fitur opt-in; nilai 0 membuat payload identik dengan request sebelum fitur ini ada. Rentangnya 0–100 % dengan maksimal dua desimal supaya satu typo tidak berubah menjadi overpay sepuluh kali."
        }
      }
    }
  },
  plates: {
    config: {
      label: "PLATE 06 · PANEL CONFIG",
      alt:
        "Panel Runtime config dengan order cooldown 200 ms, max orders 60 per menit, total price markup 10%, tombol simpan, dan menu trading mode bertuliskan SHADOW.",
      caption:
        "Panel CONFIG dengan sesi MOCK dalam mode shadow. Angka di layar adalah contoh untuk artikel ini: worker baru selalu mulai di shadow, dan restore backup juga tidak membawa mode.",
      pins: {
        cooldown: {
          label: "ORDER COOLDOWN",
          text:
            "Jeda minimum setelah satu order, 50–60.000 ms. Rem pertama adalah waktu, bukan jumlah."
        },
        maxOrders: {
          label: "MAX ORDERS / MIN",
          text:
            "Batas jumlah order dalam jendela 60 detik, 1–600. Rem kedua adalah laju; yang lebih ketat dari keduanya yang berlaku."
        },
        markup: {
          label: "TOTAL PRICE MARKUP (%)",
          text:
            "Hanya melonggarkan batas totalPrice agar fill lebih mungkin penuh. Plan, qty, dan ceiling tidak berubah; preview di bawah field menunjukkan hasilnya."
        },
        mode: {
          label: "TRADING MODE",
          text:
            "Off berhenti tanpa biaya, shadow menghitung tanpa mengirim order, live membelanjakan RLT. Ini saklar global, bukan per target."
        }
      }
    }
  }
};
