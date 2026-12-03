import { Block, Chapter, DataTable, Thesis } from "../blocks.jsx";
import { ParamCard } from "../ParamCard.jsx";
import { StockRuler } from "../figures.jsx";
import { ScreenshotPlate } from "../plates.jsx";
import { QTY_PARAMS } from "../params.js";
import { SHOTS } from "../screenshots.js";

export default function QtyParams({ tryLab }) {
  return (
    <Chapter
      id="qty"
      index="04"
      title="Qty dan modal"
      lede="Empat field menentukan ukuran order. Satu angka turunan menentukan modal terburuk yang harus kamu siapkan."
    >
      <Thesis>
        Naikkan desiredQty untuk order yang lebih gemuk, naikkan highStockThreshold untuk jarang
        menggandakan, dan naikkan minAcceptableQty untuk menolak partial receh. Qty akhir selalu dipotong
        ke stok yang benar-benar ada.
      </Thesis>

      <DataTable
        dense
        caption="Baca cepat: satu angka, satu akibat"
        columns={["Kalau kamu…", "Yang berubah"]}
        rows={[
          ["Menaikkan desiredQty", "Modal per order naik; partial lebih sering kalau buku tidak sedalam itu."],
          ["Menaikkan highStockThreshold", "Qty 2× lebih jarang aktif; exposure lebih kecil."],
          ["Menaikkan minAcceptableQty", "Partial kecil ditolak; order lebih rapi tapi fill lebih sedikit."],
          ["Mematikan allowPartialOrder", "Hanya lot penuh; semua stok < desired di-skip."]
        ]}
      />

      <StockRuler />

      <Block title="Empat angka ukuran order di form" kicker="DI FORM EDIT TARGET">
        <ScreenshotPlate shot={SHOTS.formQty} />
      </Block>

      {QTY_PARAMS.map((param) => (
        <ParamCard key={param.id} param={param} tryLab={tryLab} />
      ))}

      <Block title="Kalau begini, qty-nya berapa" kicker="SKENARIO">
        <DataTable
          columns={["Situasi", "Qty", "Catatan"]}
          rows={[
            ["Stok ≥ desired, stok < high", "desired", "Order normal."],
            ["Stok ≥ high", "2 × desired, lalu dipotong stok", "Contoh: threshold 60, stok 70 → minta 100, jadi 70."],
            ["Stok < desired, partial aktif, stok ≥ min", "seluruh stok", "Bukan sejumlah minimum. Stok 12 dengan min 10 tetap beli 12."],
            ["Stok < min atau partial mati", "skip", <>Alasan <code>stock-below-minimum</code>.</>],
            ["desired 6.000 dan doubling aktif", "10.000", "Clamp keras, bukan 12.000."],
            ["Saldo < max spend per fill", "tetap dicoba", "Bot tidak cek saldo. Marketplace bisa menolak dan target backoff."]
          ]}
        />
      </Block>
    </Chapter>
  );
}
