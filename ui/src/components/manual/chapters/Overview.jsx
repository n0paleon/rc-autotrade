import { Badge, Block, DataTable, Formula, Note, Prose } from "../blocks.jsx";
import { SignalChain } from "../figures.jsx";
import { ScreenshotPlate } from "../plates.jsx";
import { SHOTS } from "../screenshots.js";

/**
 * Page 01 is both the cover and the short version of the whole guide: the
 * decision ladder, the difference between booked profit and economic margin,
 * and the order in which an operator should fill in numbers.
 */
export default function Overview({ onNavigate }) {
  return (
    <section id="ringkas" className="manual-overview" aria-labelledby="manual-hero-title">
      <div className="manual-hero">
        <div className="manual-hero-copy">
          <p className="manual-kicker">PANDUAN BISNIS · REV 1.1</p>
          <h1 id="manual-hero-title" className="manual-hero-title">Cara deck ini<br />cari untung.</h1>
          <p className="manual-hero-lede">
            Bot tidak menebak arah pasar. Ia membandingkan ask termurah dengan ceiling yang kamu tentukan,
            lalu memilih beli atau skip. Panduan ini menjelaskan angka di balik keputusan itu, bukan tombol
            di layar.
          </p>
          <div className="manual-hero-badges">
            <Badge tone="gold">7 halaman</Badge>
            <Badge tone="info">14 field target</Badge>
            <Badge tone="signal">1 kalkulator</Badge>
            <Badge tone="muted">contoh angka</Badge>
          </div>
          <div className="manual-hero-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={() => onNavigate("harga")}>
              Mulai dari parameter harga
            </button>
            <button type="button" className="btn btn-ghost btn-lg" onClick={() => onNavigate("kalkulator")}>
              Buka kalkulator
            </button>
          </div>
          <dl className="manual-hero-rules">
            <div>
              <dt>Aturan 1</dt>
              <dd>Target price adalah <b>harga wajar versi kamu</b>, bukan target jual.</dd>
            </div>
            <div>
              <dt>Aturan 2</dt>
              <dd>Diskon auto adalah <b>pemicu beli</b>, bukan margin yang dijanjikan.</dd>
            </div>
            <div>
              <dt>Aturan 3</dt>
              <dd>Markup adalah <b>izin bayar lebih</b>, bukan biaya tetap.</dd>
            </div>
          </dl>
        </div>
        <div className="manual-hero-aside">
          <div className="manual-hero-diagram">
            <div className="manual-diagram-caption">
              <span className="manual-kicker">SATU FRAME = SATU KEPUTUSAN</span>
              <span className="manual-diagram-note">per target</span>
            </div>
            <SignalChain />
          </div>
          <p className="manual-hero-note">
            Bot hanya mengeksekusi angka yang kamu berikan. Kalau ceiling-nya masuk akal, hasilnya lebih
            masuk akal. Screenshot di halaman berikutnya menunjukkan di mana angka itu tinggal, bukan
            menggantikan penjelasannya. Angka di panduan ditulis dengan koma (0,012); kolom input memakai
            titik (0.012). Nilainya sama. Contoh memakai data MOCK, jadi angka pasar kamu pasti berbeda.
          </p>
        </div>
      </div>

      <div className="manual-chapter-body manual-overview-body">
        <Block title="Urutan cek sebelum beli" kicker="KEPUTUSAN">
          <Prose>
            <p>
              Bot berhenti di cek pertama yang gagal. Ini sebabnya alasan skip selalu spesifik, dan
              sebabnya memperbaiki satu field sering cukup.
            </p>
          </Prose>
          <DataTable
            columns={["Cek", "Kalau gagal", "Efeknya"]}
            rows={[
              ["Mode trading off", "paused", "Berhenti sebelum harga dan stok dibaca. Cooldown tidak terpakai."],
              ["Target tidak di-arm", "inactive", "Target dilewati, data pasar tetap diperbarui."],
              ["Level pasar < floor", "below-market-floor", "Tidak ada order baru, walau ask termurah sangat murah."],
              ["Ask tidak valid atau stok < 1", "invalid-price / no-stock", "Frame dilewati; tidak ada yang bisa dibeli."],
              ["Ask > ceiling + 1e-9", "price-above-target", "Stok sebanyak apa pun tidak menolong. Harga tetap penghalang."],
              ["Stok ≥ desiredQty", "beli", "Qty = desiredQty, atau 2× desiredQty saat stok ≥ highStockThreshold; lalu dipotong stok dan 10.000."],
              ["Stok < desiredQty", "partial / stock-below-minimum", "Beli seluruh stok kalau partial aktif dan stok ≥ min; kalau tidak, skip."]
            ]}
          />
        </Block>

        <Block title="Profit tercatat bukan uang tunai" kicker="HITUNGAN">
          <Prose>
            <p>
              Bot mencatat <b>(ceiling − harga beli) × qty</b>. Ceiling adalah acuan yang kamu set, bukan
              harga jual. Selama barangnya belum laku, profit itu masih klaim di atas stok.
            </p>
            <p>
              Karena acuannya ceiling, menaikkan target membuat profit tercatat ikut naik tanpa membuat
              belanjamu lebih baik. Untuk menilai strategi, bandingkan juga harga beli dengan level pasar.
            </p>
          </Prose>
          <DataTable
            columns={["Angka", "Rumus", "Menjawab"]}
            rows={[
              ["Profit tercatat", "(ceiling − harga beli) × qty", "Selisih terhadap harga wajar yang kamu set."],
              ["Margin ekonomi", "(level − harga beli) ÷ level", "Seberapa murah kamu beli dibanding pasar."],
              ["Margin modal", "profit ÷ spend", "Return terhadap uang yang benar-benar keluar."]
            ]}
          />
          <Formula
            name="Contoh satu fill"
            expression="level 0,014 · target 0,012 · beli 0,011 · qty 50"
            note="Profit tercatat 0,05 RLT. Terhadap ceiling itu 8,3 %. Terhadap level pasar, kamu beli 21,4 % lebih murah."
            example={<p>Dua persentase itu benar sekaligus. Jangan memakai yang lebih kecil untuk menyimpulkan strategi buruk, atau yang lebih besar untuk menyimpulkan strategi hebat.</p>}
          />
          <Prose>
            <p>
              Penanda bernomor di screenshot menunjuk baris yang sedang dibahas; daftar di bawah gambar
              memakai nomor yang sama. Tombol <b>Ukuran penuh</b> membuka tangkapan layar yang lebih besar.
            </p>
          </Prose>
          <ScreenshotPlate shot={SHOTS.loot} />
        </Block>

        <Block title="Urutan mengisi angka" kicker="MULAI">
          <ol className="manual-order-list">
            <li><b>Item.</b> Pilih item dengan beberapa penjual dan frame yang cukup sering.</li>
            <li><b>Ceiling.</b> Tentukan targetPrice, atau auto price dengan diskon dan cap.</li>
            <li><b>Qty.</b> Pilih desiredQty yang muat di kedalaman buku dan di modalmu.</li>
            <li><b>Rem.</b> Pasang minMarketPrice di level yang membatalkan alasan belimu.</li>
            <li><b>Modal.</b> Hitung max spend per fill, lalu siapkan saldo di atasnya.</li>
            <li><b>Uji.</b> Jalankan shadow beberapa hari. Ubah satu angka per percobaan.</li>
          </ol>
          <Note tone="safe" title="Satu pertanyaan sebelum arm">
            <p>
              Kalau kamu belum bisa menjelaskan kenapa item ini layak dibeli di harga tersebut, jangan
              pasang target. Bot tidak bisa menggantikan alasan yang belum ada.
            </p>
          </Note>
        </Block>
      </div>
    </section>
  );
}
