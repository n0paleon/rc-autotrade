import { Block, Chapter, DataTable, Note, Thesis } from "../blocks.jsx";
import { ParamCard } from "../ParamCard.jsx";
import { ScreenshotPlate } from "../plates.jsx";
import { PRICE_PARAMS } from "../params.js";
import { SHOTS } from "../screenshots.js";

export default function PriceParams({ tryLab, onNavigate }) {
  return (
    <Chapter
      id="harga"
      index="02"
      title="Parameter harga"
      lede="Lima field menentukan harga berapa yang boleh dibayar, seberapa dalam menunggu, dan kapan berhenti. Ini bagian yang paling menentukan untung atau rugi."
    >
      <Thesis>
        Naikkan target untuk membeli lebih sering, naikkan diskon untuk membeli lebih murah, pasang cap
        untuk membatasi saat level naik, dan pasang floor untuk berhenti saat level turun. Kalau ragu,
        ubah satu angka dulu.
      </Thesis>

      <DataTable
        dense
        caption="Baca cepat: satu angka, satu akibat"
        columns={["Kalau kamu…", "Yang berubah"]}
        rows={[
          ["Menaikkan targetPrice", "Fill lebih sering; margin per fill tipis; profit tercatat naik karena acuan ikut naik."],
          ["Menaikkan diskon auto", "Ceiling lebih dalam; fill lebih jarang; selisih terhadap level lebih besar."],
          ["Melonggarkan autoPriceCap", "Ceiling boleh ikut naik saat level melonjak; risiko bayar kemahalan naik."],
          ["Menaikkan minMarketPrice", "Order baru berhenti lebih awal; lebih aman dari tren turun, lebih sedikit crash dalam."]
        ]}
      />

      <Block title="Tempat angka harga diisi" kicker="DI FORM EDIT TARGET">
        <ScreenshotPlate shot={SHOTS.formPrice} />
      </Block>

      {PRICE_PARAMS.map((param) => (
        <ParamCard key={param.id} param={param} tryLab={tryLab} onNavigate={onNavigate} />
      ))}

      <Block title="Kalau begini, dampaknya apa" kicker="SKENARIO">
        <DataTable
          columns={["Situasi", "Yang terjadi", "Yang perlu diubah"]}
          rows={[
            ["Ask termurah di atas ceiling", "Skip, walau stok 500 unit. Harga tetap penghalang.", "Turunkan target atau naikkan diskon."],
            ["Ask tepat di ceiling", "Beli. Profit tercatat 0, tapi kamu sudah membeli di batas wajar.", "Tidak perlu apa-apa; 0 bukan kerugian."],
            ["Target dinaikkan 10 %", "Fill lebih sering, profit per fill turun, profit tercatat naik karena acuan ikut naik.", "Nilai ulang harga wajar; jangan menilai dari profit tercatat."],
            ["Diskon dinaikkan 20 % → 40 %", "Ceiling turun dari 80 % ke 60 % dari level. Fill lebih jarang, tapi edge terhadap level lebih besar.", "Geser 5–10 poin, lalu lihat sinyal di shadow."],
            ["Cap dipasang di bawah hasil rumus", "Ceiling = cap. Level boleh naik, harga yang mau dibayar tetap.", "Pasang cap di harga wajar maksimal."],
            ["Floor di atas level pasar", "Semua order baru berhenti, walau ask termurah sangat murah.", "Turunkan floor kalau valuasi masih valid."],
            ["Auto aktif tapi level belum ada", "Ceiling memakai targetPrice sebagai fallback.", "Biarkan; level terbentuk setelah frame pertama."],
            ["Crash saat engine sibuk", "Level tidak turun selama 60 detik. Ask tetap sinyal beli, tapi eksekusi menunggu engine bisa bertindak.", "Pahami jeda regime; ini bukan kerusakan."]
          ]}
        />
      </Block>

      <Note tone="warn" title="Tiga kesalahan yang paling mahal">
        <ul>
          <li><b>Target di atas level pasar.</b> Bot membeli di harga normal dan mencatat “profit” karena acuannya juga tinggi.</li>
          <li><b>Diskon terlalu kecil.</b> Auto price menyala, tapi ceiling-nya praktis menyentuh level. Tidak ada edge.</li>
          <li><b>Floor tidak dipasang.</b> Bot terus membeli saat pasar turun, karena setiap ask murah terlihat seperti peluang.</li>
        </ul>
      </Note>
    </Chapter>
  );
}
