import { Block, Chapter, DataTable, Formula, Note, Prose, Thesis } from "../blocks.jsx";
import { ScreenshotPlate } from "../plates.jsx";
import { SHOTS } from "../screenshots.js";

export default function Config() {
  return (
    <Chapter
      id="config"
      index="06"
      title="Config dan markup"
      lede="Config mengatur seberapa cepat bot bergerak dan seberapa jauh ia boleh membayar lebih. Target tetap yang menentukan apa yang dibeli."
    >
      <Thesis>
        Off berhenti tanpa biaya, shadow berlatih dengan ritme yang sama seperti live, dan markup hanya
        memperlonggar batas total purchase — bukan mengubah qty atau keputusan.
      </Thesis>

      <Block title="Empat kontrol ritme di panel CONFIG" kicker="DI PANEL">
        <ScreenshotPlate shot={SHOTS.config} />
      </Block>

      <Block title="Mode menentukan apa yang boleh terjadi" kicker="MODE">
        <DataTable
          columns={["Mode", "Menghitung?", "Pakai cooldown?", "Kirim order?", "Catatan"]}
          rows={[
            ["off", "Tidak", "Tidak", "Tidak", "Berhenti sebelum harga dan stok dibaca. Paling murah dan paling aman."],
            ["shadow", "Ya", "Ya", "Tidak", "Ritme latihan dibuat sama dengan live supaya hasil uji tidak menipu."],
            ["live", "Ya", "Ya", "Ya", "Butuh sesi Rollercoin yang valid. Ini satu-satunya mode yang membelanjakan RLT."]
          ]}
        />
        <Note tone="info" title="Default dan restore">
          <p>
            Database baru mulai di shadow. Backup tidak membawa mode, jadi worker yang dipulihkan selalu
            mulai dari shadow dan harus di-arm sendiri.
          </p>
        </Note>
      </Block>

      <Block title="Dua rem yang bekerja bersamaan" kicker="PACING">
        <Formula
          name="Laju order efektif"
          expression="jarakEfektif = max(delayPerOrder, 60.000 / maxOrdersPerMinute)"
          note="Delay adalah jeda minimum setelah satu order. Max orders adalah batas jumlah slot dalam jendela 60 detik. Batas yang lebih ketat menentukan laju rata-rata."
          example={<p>Delay <code>200</code> ms dan batas <code>60</code> per menit → laju rata-rata <code>1</code> order/detik. Burst singkat masih mungkin sampai slot 60 detik habis.</p>}
        />
        <Prose>
          <p>
            Delay menerima 50–60.000 ms, dan max orders menerima 1–600 per menit. Batas bawah 50 ms
            mencegah bot membanjiri upstream; batas atas menjaga satu setelan salah ketik tidak membuat
            worker diam selamanya.
          </p>
          <p>
            Cooldown dan rate itu global, bukan per target. Kalau sepuluh target memberi sinyal di menit
            yang sama, mereka berebut slot yang sama.
          </p>
        </Prose>
        <DataTable
          columns={["Gaya", "Delay", "Max per menit", "Markup", "Kapan dipakai"]}
          rows={[
            ["Belajar", "500 ms", "30", "0 %", "Satu target, qty kecil, mode shadow."],
            ["Normal", "200 ms", "60", "0–5 %", "Setelah fill shadow masuk akal dan kamu siap memantau."],
            ["Agresif", "50 ms", "150", "0–5 %, maks 10 %", "Item sangat likuid dan kamu paham risikonya."]
          ]}
        />
      </Block>

      <Block title="Markup: ruang untuk fill penuh, dengan harga" kicker="TOTAL PRICE">
        <Formula
          name="Batas total purchase"
          expression="totalPrice = roundMicro(hargaBeli × qty × (1 + markup / 100))"
          note="Markup hanya menaikkan batas total yang boleh dibelanjakan marketplace. Plan, qty, dan ceiling tidak berubah."
          example={<p>Total <code>1,000000</code> RLT dengan markup <code>10 %</code> dikirim sebagai batas <code>1,100000</code> RLT.</p>}
        />
        <Prose>
          <p>
            Tanpa markup, request dikirim persis sebesar harga kali qty. Kalau buku bergerak sedikit antara
            frame dan purchase, order bisa terisi sebagian. Markup memberi ruang supaya order lebih
            mungkin penuh.
          </p>
          <p>
            Jebakannya: marketplace boleh mengambil sisa unit dari level yang lebih mahal selama totalnya
            masih di bawah batas markup. Harga unit rata-rata bisa melewati ask yang memicu order, bahkan
            melewati target.
          </p>
        </Prose>
        <DataTable
          columns={["Markup", "Efek", "Cocok untuk"]}
          rows={[
            ["0 %", "Request persis. Fill penuh lebih sulit saat buku tipis atau bergerak cepat.", "Belajar, item tipis, dan audit ketat."],
            ["0–5 %", "Sedikit ruang untuk fill; overpay maksimal masih kecil.", "Item likuid dengan qty kecil."],
            ["5–10 %", "Fill lebih mudah, tapi harga unit bisa naik cukup jauh.", "Item sangat likuid yang tetap kamu pantau."],
            ["Di atas 10 %", "Izin membayar jauh di atas rencana.", "Hanya kalau kamu paham betul risikonya."]
          ]}
        />
        <Note tone="warn" title="Kenapa default 0 %">
          <p>
            Upgrade tidak boleh diam-diam menaikkan batas bayar setiap order. Markup adalah fitur opt-in;
            nilai 0 membuat payload identik dengan request sebelum fitur ini ada. Rentangnya 0–100 % dengan
            maksimal dua desimal supaya satu typo tidak berubah menjadi overpay sepuluh kali.
          </p>
        </Note>
      </Block>
    </Chapter>
  );
}
