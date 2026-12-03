import { Block, Chapter, DataTable, Note, Prose, Thesis } from "../blocks.jsx";
import { PlannerLab } from "../PlannerLab.jsx";

export default function Lab({ request }) {
  return (
    <Chapter
      id="kalkulator"
      index="07"
      title="Kalkulator dan diagnosis"
      lede="Isi angka seperti mengisi target. Verdict dan jejak keputusan menunjukkan di mana satu frame berhenti — tanpa menghubungi worker."
    >
      <Thesis>
        Ubah satu variabel, lihat keputusan dan modalnya, lalu cocokkan gejala di tabel diagnosis. Jangan
        mengubah tiga angka sekaligus; kamu tidak akan tahu mana yang bekerja.
      </Thesis>

      <Block title="Uji satu frame" kicker="COBA">
        <PlannerLab request={request} />
      </Block>

      <Block title="Kalau hasil belum sesuai" kicker="DIAGNOSA">
        <DataTable
          columns={["Gejala", "Penyebab paling mungkin", "Yang diubah"]}
          rows={[
            ["Tidak pernah dapat fill", "Target terlalu rendah, diskon terlalu besar, floor terlalu tinggi, atau item terlalu tipis.", "Turunkan target 5–10 %, turunkan diskon 5–10 poin, atau turunkan floor. Satu per satu."],
            ["Sering fill tapi harga jelek", "Target terlalu tinggi, diskon terlalu kecil, cap longgar, atau markup terlalu besar.", "Turunkan target, naikkan diskon, ketatkan cap, atau kembalikan markup ke 0."],
            ["Banyak partial kecil", "desiredQty jauh di atas kedalaman buku, min terlalu rendah, partial aktif.", "Turunkan desired atau naikkan min. Matikan partial kalau hanya mau lot besar."],
            ["Profit negatif padahal beli di bawah target", "Markup membuat fill lebih mahal, atau target acuannya terlalu tinggi.", "Kurangi markup, audit harga unit vs target, lalu turunkan target kalau perlu."],
            ["Doubling kejadian terus", "highStockThreshold terlalu rendah.", "Naikkan threshold atau set ke 1.000.000."],
            ["Berhenti beli saat harga murah", "Floor terlalu tinggi, atau level auto baru turun setelah 60 detik.", "Turunkan floor kalau valuasi masih valid; pahami jeda regime."]
          ]}
        />
        <Prose>
          <p>
            Kumpulkan minimal 20–30 fill atau dua minggu data sebelum menyimpulkan. Satu fill bisa
            kebetulan bagus atau kebetulan jelek.
          </p>
        </Prose>
      </Block>

      <Block title="Sebelum pindah ke live" kicker="CHECKLIST">
        <ul className="manual-checklist manual-checklist-box">
          <li>Kamu bisa menjelaskan harga wajar item dan alasan di baliknya.</li>
          <li>Ceiling, diskon, dan qty sudah diuji di shadow minimal beberapa hari.</li>
          <li>Cap dan floor terpasang kalau auto price aktif.</li>
          <li>Max spend per fill masih di dalam modal yang siap kamu kehilangan.</li>
          <li>Markup mulai dari 0 atau kecil, bukan langsung besar.</li>
          <li>Kamu tahu cara berhenti: mode off, dan kamu memang akan memakainya kalau perlu.</li>
        </ul>
      </Block>

      <Note tone="safe" title="Pesan terakhir">
        <p>
          Bot cuma mengeksekusi angka yang kamu beri. Kalau kamu belum bisa menjelaskan kenapa item ini
          layak dibeli di harga tertentu, jangan pasang target dulu.
        </p>
      </Note>
    </Chapter>
  );
}
