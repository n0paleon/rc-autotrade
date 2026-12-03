import { Block, Chapter, DataTable, Formula, Note, Thesis } from "../blocks.jsx";
import { AutoPriceTrace } from "../figures.jsx";
import { ScreenshotPlate } from "../plates.jsx";
import { SHOTS } from "../screenshots.js";

export default function AutoLevel() {
  return (
    <Chapter
      id="auto"
      index="03"
      title="Cara auto price memilih level"
      lede="Auto price tidak memakai ask termurah mentah. Ia membangun level yang sudah “matang”, lalu menurunkan ceiling dari level itu. Setiap jeda punya alasan."
    >
      <Thesis>
        Satu tick murah adalah sinyal beli, bukan level baru. Level hanya bergerak setelah harga bertahan,
        dan crash baru dianggap perubahan level setelah 60 detik saat engine benar-benar bisa membeli.
      </Thesis>

      <Block title="Empat angka, empat alasan" kicker="MEKANIK">
        <DataTable
          columns={["Jeda", "Apa yang terjadi", "Kenapa angka ini"]}
          rows={[
            ["5 detik", "Harga harus bertahan sebelum boleh masuk hitungan.", "p99 order round-trip di produksi sekitar 4 detik. Wick yang tidak sempat kamu beli tidak boleh menggeser level."],
            ["15 detik", "Satu bucket diratakan dengan median berbobot waktu.", "Listing bait yang hanya muncul satu frame tidak punya bobot cukup untuk menjadi median."],
            ["20 detik", "EMA level: makin lama jarak antar sampel, makin cepat level mengejar.", "Satu konstanta menangani item yang bergerak tiap detik sekaligus miner yang dikutip sekali semenit."],
            ["60 detik", "Harga di bawah ceiling baru dianggap crash sungguhan.", "Kalau harga murah bertahan selama itu padahal engine bisa membeli, kemungkinan besar pasarnya memang bergerak."]
          ]}
        />
      </Block>

      <Formula
        name="Ceiling auto"
        expression={"ceiling = level × (1 - diskon / 100)\nceiling = min(ceiling, cap)   kalau cap dipasang"}
        note="Level adalah hasil olahan di atas, bukan ask termurah. Cap hanya bisa menurunkan ceiling, tidak pernah menaikkannya."
        example={<p>Level <code>0,014</code> dan diskon <code>20 %</code> → ceiling <code>0,0112</code> RLT.</p>}
      />

      <Block title="Cara kartu menampilkan ceiling itu" kicker="DI KARTU TARGET">
        <ScreenshotPlate shot={SHOTS.cardAuto} />
      </Block>

      <AutoPriceTrace />

      <Block title="Kalau begini, level-nya bagaimana" kicker="SKENARIO">
        <DataTable
          columns={["Situasi", "Level", "Keputusan"]}
          rows={[
            ["Listing nyasar satu tick di bawah ceiling", "Tidak berubah.", "Tetap sinyal beli. Ini yang ingin ditangkap."],
            ["Harga murah bertahan kurang dari 5 detik", "Tidak masuk median.", "Tidak ada order kecuali masih di bawah ceiling saat frame datang."],
            ["Harga normal naik 20 %", "Mengikuti lewat EMA 20 detik.", "Ceiling ikut naik; cap menahan kalau dipasang."],
            ["Crash 50 % bertahan 5 detik", "Belum berubah.", "Kalau ask di bawah ceiling dan engine bisa bertindak, bot membeli."],
            ["Crash bertahan 60 detik saat engine bisa bertindak", "Turun ke harga crash.", "Ceiling ikut turun; ask lama bisa berubah jadi di atas ceiling dan berhenti beli."],
            ["Crash 60 detik tapi engine sedang backoff", "Tetap di level lama.", "Regime tidak diterima sampai engine kembali bisa bertindak."],
            ["Feed jarang, satu harga per menit", "Langsung mengejar harga baru.", "Normal untuk miner yang jarang muncul di frame."]
          ]}
        />
      </Block>

      <Block title="Cara memilih diskon tanpa menebak" kicker="KALIBRASI">
        <ol className="manual-order-list">
          <li>Tentukan level wajar dari harga yang sering muncul dalam 1–3 hari, bukan listing hari ini.</li>
          <li>Catat koreksi biasa dan koreksi dalam item itu. Kalau koreksi biasa 8 % dan dalam 18 %, diskon 10–12 % sering kena; 18–20 % lebih jarang.</li>
          <li>Pilih satu angka sesuai kesabaranmu, lalu uji di shadow beberapa hari.</li>
          <li>Geser 5–10 poin sekali ubah. Perubahan 30 poin hanya memberi kamu tebakan baru, bukan data pembanding.</li>
        </ol>
        <Note tone="warn" title="Default 40 % bukan angka suci">
          <p>
            Ia cuma titik awal aplikasi: cukup dalam untuk banyak item, tapi tetap punya peluang fill. Item
            dengan koreksi 8 % akan terasa lambat di 40 %; item liar bisa terasa terlalu dekat di 15 %.
          </p>
        </Note>
      </Block>
    </Chapter>
  );
}
