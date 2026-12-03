import { Block, Chapter, DataTable, Note, Thesis } from "../blocks.jsx";
import { ParamCard } from "../ParamCard.jsx";
import { ScreenshotPlate } from "../plates.jsx";
import { ITEM_PARAMS } from "../params.js";
import { SHOTS } from "../screenshots.js";

export default function ItemParams({ tryLab }) {
  const itemId = ITEM_PARAMS.find((param) => param.id === "itemId");
  const active = ITEM_PARAMS.find((param) => param.id === "active");

  return (
    <Chapter
      id="item"
      index="05"
      title="Item, label, dan saklar"
      lede="Hanya itemId dan active yang mengubah keputusan beli. Sisanya membantu kamu membaca deck, bukan mengubah harga."
    >
      <Thesis>
        Pilih item yang likuid dulu. Setelah item benar, label dan warna cuma kosmetik, sedangkan active
        adalah rem per target yang bisa kamu pakai tanpa menghapus histori.
      </Thesis>

      <Block title="Identitas dan saklar di kepala kartu" kicker="DI KARTU TARGET">
        <ScreenshotPlate shot={SHOTS.cardItem} />
      </Block>

      {itemId ? <ParamCard param={itemId} tryLab={tryLab} /> : null}

      <Block title="Tiga field yang tidak mengubah order" kicker="TAMPILAN & TEKNIS">
        <DataTable
          columns={["Field", "Dipakai untuk", "Kalau salah"]}
          rows={[
            ["label", "Nama di kartu, loot log, dan pencarian. Otomatis, maks 48 karakter.", "Order tetap jalan. Kamu cuma lebih sulit membaca hasil."],
            ["itemType", "Lookup item-info dan payload purchase. Default mutation_component.", "Lookup lebih lambat. Frame yang membawa tipe benar akan mengoreksi."],
            ["rarityColor", "Aksen warna kartu. Hex 6 digit dari item-info.", "Tidak ada dampak ke order."]
          ]}
        />
      </Block>

      {active ? <ParamCard param={active} tryLab={tryLab} /> : null}

      <Block title="Kriteria item sebelum diburu" kicker="SELEKSI">
        <ul className="manual-checklist manual-checklist-box">
          <li><b>Beberapa penjual.</b> Satu listing bukan pasar; itu cuma niat satu orang.</li>
          <li><b>Frame cukup sering.</b> Item yang muncul sekali sehari sulit diuji dan sulit dijual lagi.</li>
          <li><b>Buku cukup dalam.</b> Stok termurah biasanya 2 unit akan membuat desired 50 selalu partial.</li>
          <li><b>Spread wajar.</b> Jarak beli-jual yang terlalu lebar membuat harga wajar sulit dipercaya.</li>
          <li><b>Bukan harga pump.</b> Harga yang naik karena ramai dibicarakan bukan harga wajar.</li>
        </ul>
        <Note tone="warn" title="Mode off mengalahkan active">
          <p>
            Target yang aktif tetap berhenti kalau mode trading off. Matikan saklar per target hanya kalau
            kamu ingin satu item berhenti tanpa menghentikan seluruh operasi.
          </p>
        </Note>
      </Block>
    </Chapter>
  );
}
