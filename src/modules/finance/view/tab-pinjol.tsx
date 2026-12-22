import { useState } from "react";
import { Tombol } from "@/components/tombol";
import type { DashboardData, PinjolView } from "@/lib/dashboard";
import { hitungPinjaman, simulasiRincianPinjaman } from "@/lib/loans";
import { rp } from "./format";
import { InputRupiah } from "./input-rupiah";
import type { Kirim, MintaKonfirmasi } from "./tipe";

const LABEL_PERIODE: Record<PinjolView["bungaPeriode"], string> = {
  hari: "per hari",
  bulan: "per bulan",
  tahun: "per tahun",
};

const LABEL_TENOR: Record<PinjolView["tenorSatuan"], string> = {
  hari: "hari",
  bulan: "bulan",
};

function persen(n: number): string {
  return n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
}

function statusTempo(l: PinjolView): string {
  if (l.lewatTempo) return "lewat tempo";
  if (l.sisaHari === 0) return "jatuh tempo hari ini";
  if (l.sisaHari > 0) return `${l.sisaHari} hari lagi`;
  return "";
}

export function Pinjol({
  data,
  kirim,
  sibuk,
  mintaKonfirmasi,
}: {
  data: DashboardData;
  kirim: Kirim;
  sibuk: boolean;
  mintaKonfirmasi: MintaKonfirmasi;
}) {
  const [nama, setNama] = useState("");
  const [pokok, setPokok] = useState("");
  const [bungaPersen, setBungaPersen] = useState("");
  const [bungaPeriode, setBungaPeriode] = useState<PinjolView["bungaPeriode"]>("bulan");
  const [tenor, setTenor] = useState("");
  const [tenorSatuan, setTenorSatuan] = useState<PinjolView["tenorSatuan"]>("bulan");
  const [biayaAdmin, setBiayaAdmin] = useState("");
  const [tanggal, setTanggal] = useState(data.hariIni);
  const [catatan, setCatatan] = useState("");
  const [bayarInput, setBayarInput] = useState<Record<number, string>>({});
  const [simPokok, setSimPokok] = useState("500000");
  const [simTenor, setSimTenor] = useState("3");
  const [simBiayaPencairan, setSimBiayaPencairan] = useState("0");
  const [simBiayaCicilan, setSimBiayaCicilan] = useState("27000");
  const [simSatuanBiayaCicilan, setSimSatuanBiayaCicilan] = useState<"total" | "perBulan">("total");
  const [simBiayaProteksi, setSimBiayaProteksi] = useState("4500");
  const [simTanggal, setSimTanggal] = useState(data.hariIni);

  const angkaPokok = Number(pokok || 0);
  const angkaBunga = Number(bungaPersen || 0);
  const angkaTenor = Number(tenor || 0);
  const angkaAdmin = Number(biayaAdmin || 0);
  const bisaHitung =
    /^\d{4}-\d{2}-\d{2}$/.test(tanggal) &&
    Number.isSafeInteger(angkaPokok) &&
    angkaPokok > 0 &&
    Number.isFinite(angkaBunga) &&
    angkaBunga >= 0 &&
    angkaBunga <= 1000 &&
    Number.isInteger(angkaTenor) &&
    angkaTenor >= 1 &&
    angkaTenor <= 3650 &&
    Number.isSafeInteger(angkaAdmin) &&
    angkaAdmin >= 0;
  const hasilHitung = bisaHitung
    ? hitungPinjaman({
        pokok: angkaPokok,
        bungaPersen: angkaBunga,
        bungaPeriode,
        tenor: angkaTenor,
        tenorSatuan,
        biayaAdmin: angkaAdmin,
        tanggal,
      })
    : null;
  const preview = hasilHitung && Number.isSafeInteger(hasilHitung.totalTagihan) ? hasilHitung : null;
  const angkaSimulasi = {
    pokok: Number(simPokok),
    tenorBulan: Number(simTenor),
    biayaPencairan: Number(simBiayaPencairan),
    biayaCicilan: Number(simBiayaCicilan),
    biayaCicilanSatuan: simSatuanBiayaCicilan,
    biayaProteksi: Number(simBiayaProteksi),
    tanggal: simTanggal,
  };
  const bisaSimulasi =
    /^\\d{4}-\\d{2}-\\d{2}$/.test(simTanggal) &&
    Number.isSafeInteger(angkaSimulasi.pokok) &&
    angkaSimulasi.pokok > 0 &&
    Number.isInteger(angkaSimulasi.tenorBulan) &&
    angkaSimulasi.tenorBulan >= 1 &&
    angkaSimulasi.tenorBulan <= 120 &&
    [angkaSimulasi.biayaPencairan, angkaSimulasi.biayaCicilan, angkaSimulasi.biayaProteksi].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    );
  const hasilSimulasi = bisaSimulasi ? simulasiRincianPinjaman(angkaSimulasi) : null;

  async function tambah() {
    if (!preview) return;
    const ok = await kirim("/api/loans", "POST", {
      aksi: "tambah",
      nama,
      pokok: angkaPokok,
      bungaPersen: angkaBunga,
      bungaPeriode,
      tenor: angkaTenor,
      tenorSatuan,
      biayaAdmin: angkaAdmin,
      tanggal,
      catatan: catatan || null,
    });
    if (ok) {
      setNama("");
      setPokok("");
      setBungaPersen("");
      setTenor("");
      setBiayaAdmin("");
      setCatatan("");
      setTanggal(data.hariIni);
    }
  }

  async function bayar(id: number, penuh: boolean) {
    const nominalBayar = penuh ? null : Number(bayarInput[id] || 0);
    if (!penuh && (!nominalBayar || nominalBayar <= 0)) return;
    const ok = await kirim("/api/loans", "POST", { aksi: "bayar", id, nominal: nominalBayar });
    if (ok) setBayarInput((b) => ({ ...b, [id]: "" }));
  }

  async function batal(id: number, namaPinjol: string) {
    if (!(await mintaKonfirmasi("Batalkan pinjol?", `Catatan pinjol ${namaPinjol} akan dibatalkan.`))) return;
    await kirim("/api/loans", "POST", { aksi: "batal", id });
  }

  const r = data.pinjolRingkasan;
  const aktif = data.pinjol.filter((l) => l.status === "aktif");
  const selesai = data.pinjol.filter((l) => l.status !== "aktif");

  return (
    <div className="cn-halaman">
      <article className="saldo-kartu cn-span">
        <div className="saldo-teks">
          <p className="saldo-label">Total utang aktif</p>
          <p className="saldo-angka">{rp(r.totalUtang)}</p>
          <div className="cn-hero-mini">
            <span>Pinjol <b>{rp(r.totalSisa)}</b></span>
            <span>Utang lain <b>{rp(r.totalUtangLain)}</b></span>
            <span>Jatuh tempo terdekat <b>{r.jatuhTempoTerdekat ?? "—"}</b></span>
          </div>
        </div>
      </article>

      <div className="stat-row cn-span">
        <article className="stat-kartu">
          <p className="stat-label">Sisa tagihan pinjol</p>
          <p className="angka">{rp(r.totalSisa)}</p>
          <p className="muted kecil">Dari total tagihan {rp(r.totalTagihan)}</p>
        </article>
        <article className="stat-kartu">
          <p className="stat-label">Total bunga pinjol</p>
          <p className="angka">{rp(r.totalBunga)}</p>
          <p className="muted kecil">Akumulasi pinjol aktif</p>
        </article>
        <article className="stat-kartu">
          <p className="stat-label">Estimasi cicilan/bulan</p>
          <p className="angka">{rp(r.bebanPerBulan)}</p>
          <p className="muted kecil">Perkiraan dari tenor, bukan jadwal resmi</p>
        </article>
        <article className="stat-kartu">
          <p className="stat-label">Lewat tempo</p>
          <p className="angka">{r.lewatTempo}</p>
          <p className="muted kecil">{r.jumlahAktif} pinjol aktif</p>
        </article>
      </div>

      <section className="kartu cn-span">
        <div className="baris-antara">
          <h2>Prioritas pelunasan</h2>
          <span className="badge">{data.prioritasUtang.length} utang aktif</span>
        </div>
        <p className="muted kecil">
          Urutan dari yang paling mendesak: lewat tempo, bunga tahunan tertinggi, lalu jatuh tempo terdekat.
          Utang lain dari tab Piutang &amp; utang ikut dihitung.
        </p>
        <ul className="cn-legend">
          {data.prioritasUtang.map((p) => (
            <li key={p.id}>
              <span className={`badge ${p.jenis === "pinjol" ? "tipe-out" : "tipis"}`}>
                {p.jenis === "pinjol" ? "Pinjol" : "Utang"}
              </span>
              <span>
                <b>{p.nama}</b>
                <small className="muted kecil">
                  {p.alasan}
                  {p.jatuhTempo ? ` · tempo ${p.jatuhTempo}` : ""}
                </small>
              </span>
              <b>{rp(p.sisa)}</b>
            </li>
          ))}
        </ul>
        {!data.prioritasUtang.length ? (
          <p className="muted kecil">Belum ada utang aktif. Tambahkan pinjol di bawah atau catat utang lain di tab Piutang &amp; utang.</p>
        ) : null}
      </section>

      <section className="kartu cn-span">
        <div className="baris-antara">
          <h2>Simulasi rincian pinjaman</h2>
          <span className="badge">Model biaya per cicilan</span>
        </div>
        <p className="muted kecil">
          Meniru rincian pada gambar: biaya pencairan dipotong dari dana diterima, biaya cicilan dibayar setiap bulan,
          dan proteksi ditambahkan ke tagihan. Simulasi ini tidak menyimpan pinjaman.
        </p>
        <div className="form form-baris">
          <label>
            Total pinjaman (Rp)
            <InputRupiah value={simPokok} onChange={setSimPokok} />
          </label>
          <label>
            Durasi (bulan)
            <input type="number" min={1} max={120} step={1} value={simTenor} onChange={(e) => setSimTenor(e.target.value)} />
          </label>
          <label>
            Tanggal pengajuan
            <input type="date" value={simTanggal} onChange={(e) => setSimTanggal(e.target.value)} />
          </label>
          <label>
            Biaya pencairan (dipotong)
            <InputRupiah value={simBiayaPencairan} onChange={setSimBiayaPencairan} />
          </label>
          <label>
            Satuan biaya cicilan
            <select
              value={simSatuanBiayaCicilan}
              onChange={(e) => setSimSatuanBiayaCicilan(e.target.value as "total" | "perBulan")}
            >
              <option value="total">Total seluruh tenor</option>
              <option value="perBulan">Per bulan</option>
            </select>
          </label>
          <label>
            Biaya cicilan {simSatuanBiayaCicilan === "perBulan" ? "per bulan" : "total"}
            <InputRupiah value={simBiayaCicilan} onChange={setSimBiayaCicilan} />
          </label>
          <label>
            Biaya proteksi pinjaman
            <InputRupiah value={simBiayaProteksi} onChange={setSimBiayaProteksi} />
          </label>
        </div>
        {hasilSimulasi ? (
          <>
            <div className="stat-row" style={{ marginTop: 14 }}>
              <article className="stat-kartu">
                <p className="stat-label">Dana diterima</p>
                <p className="angka">{rp(hasilSimulasi.danaDiterima)}</p>
                <p className="muted kecil">Pinjaman dikurangi biaya pencairan</p>
              </article>
              <article className="stat-kartu">
                <p className="stat-label">Total dibayar</p>
                <p className="angka">{rp(hasilSimulasi.totalBayar)}</p>
                <p className="muted kecil">Pokok + biaya cicilan + proteksi</p>
              </article>
              <article className="stat-kartu">
                <p className="stat-label">Total biaya</p>
                <p className="angka">{rp(hasilSimulasi.totalBiaya)}</p>
                <p className="muted kecil">Termasuk potongan pencairan</p>
              </article>
            </div>
            <ul className="cn-daftar-pil">
              <li>
                Biaya pencairan <b>{rp(angkaSimulasi.biayaPencairan)}</b> · biaya cicilan{" "}
                {simSatuanBiayaCicilan === "perBulan" ? `${rp(angkaSimulasi.biayaCicilan)} × ${angkaSimulasi.tenorBulan} = ` : "total "}
                <b>{rp(hasilSimulasi.totalBiayaCicilan)}</b> · proteksi <b>{rp(angkaSimulasi.biayaProteksi)}</b>
              </li>
            </ul>
            <div className="baris-antara" style={{ marginTop: 14 }}>
              <h3>Rincian pembayaran bulanan</h3>
              <span className="badge">{hasilSimulasi.cicilan.length} cicilan</span>
            </div>
            <ul className="cn-legend">
              {[...hasilSimulasi.cicilan].reverse().map((c) => (
                <li key={c.ke}>
                  <span>
                    <b>{c.ke}/{hasilSimulasi.cicilan.length}, {rp(c.nominal)}</b>
                    <small className="muted kecil">Jatuh tempo: {c.jatuhTempo}</small>
                  </span>
                  <b className="muted">Sisa tagihan</b>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted kecil">Isi nominal dan durasi yang valid untuk melihat simulasi.</p>
        )}
      </section>

      <section className="kartu cn-span">
        <div className="baris-antara">
          <h2>Catat pinjol</h2>
          <span className="badge tipe-out">Pinjaman</span>
        </div>
        <div className="form form-baris">
          <label>
            Nama pinjol
            <input value={nama} onChange={(e) => setNama(e.target.value)} placeholder="contoh: Kredivo / AdaPundi" maxLength={80} />
          </label>
          <label>
            Pokok pinjaman (Rp)
            <InputRupiah value={pokok} onChange={setPokok} placeholder="contoh 1.000.000" />
          </label>
          <label>
            Bunga (%)
            <input
              type="number"
              min={0}
              max={1000}
              step="0.01"
              value={bungaPersen}
              onChange={(e) => setBungaPersen(e.target.value)}
              placeholder="contoh 0.3"
            />
          </label>
          <label>
            Periode bunga
            <select value={bungaPeriode} onChange={(e) => setBungaPeriode(e.target.value as PinjolView["bungaPeriode"])}>
              <option value="hari">Per hari</option>
              <option value="bulan">Per bulan</option>
              <option value="tahun">Per tahun</option>
            </select>
          </label>
          <label>
            Tenor
            <input
              type="number"
              min={1}
              max={3650}
              step={1}
              value={tenor}
              onChange={(e) => setTenor(e.target.value)}
              placeholder="contoh 14 atau 3"
            />
          </label>
          <label>
            Satuan tenor
            <select value={tenorSatuan} onChange={(e) => setTenorSatuan(e.target.value as PinjolView["tenorSatuan"])}>
              <option value="hari">Hari</option>
              <option value="bulan">Bulan</option>
            </select>
          </label>
          <label>
            Biaya admin (opsional)
            <InputRupiah value={biayaAdmin} onChange={setBiayaAdmin} placeholder="contoh 50.000" />
          </label>
          <label>
            Tanggal pinjam
            <input type="date" value={tanggal} max={data.hariIni} onChange={(e) => setTanggal(e.target.value)} />
          </label>
          <label>
            Catatan (opsional)
            <input value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="contoh untuk kebutuhan darurat" maxLength={200} />
          </label>
          <Tombol lebar onClick={() => void tambah()} disabled={sibuk || !nama.trim() || !preview}>
            Simpan pinjol
          </Tombol>
        </div>
        {bisaHitung && !preview ? (
          <p className="muted kecil">Total tagihan terlalu besar untuk dihitung dengan aman.</p>
        ) : null}
        {preview ? (
          <ul className="cn-daftar-pil">
            <li>
              Perkiraan total tagihan <b>{rp(preview.totalTagihan)}</b> (pokok {rp(angkaPokok)}
              {preview.bungaTotal ? ` + bunga ${rp(preview.bungaTotal)}` : ""}
              {angkaAdmin ? ` + admin ${rp(angkaAdmin)}` : ""}) · jatuh tempo <b>{preview.jatuhTempo}</b> · setara{" "}
              <b>{persen(preview.bungaTahunan)}%/tahun</b>. Bunga dihitung flat, 1 bulan = 30 hari, 1 tahun = 365 hari.
            </li>
          </ul>
        ) : null}
      </section>

      <section className="kartu cn-span">
        <div className="baris-antara">
          <h2>Pinjaman aktif</h2>
          <span className="badge">{aktif.length} pinjol</span>
        </div>
        <ul className="cn-goal">
          {aktif.map((l) => (
            <li key={l.id}>
              <div className="baris-antara">
                <span className="baris-antara">
                  <span className="badge tipe-out">Pinjol</span>
                  <b>{l.nama}</b>
                </span>
                <b className="ringkas-jumlah">{rp(l.sisa)}</b>
              </div>
              <p className="muted kecil">
                Pokok {rp(l.pokok)} · bunga {persen(l.bungaPersen)}% {LABEL_PERIODE[l.bungaPeriode]} · tenor {l.tenor}{" "}
                {LABEL_TENOR[l.tenorSatuan]} · tempo {l.jatuhTempo}
                {statusTempo(l) ? ` (${statusTempo(l)})` : ""}
              </p>
              <p className="muted kecil">
                Total tagihan {rp(l.totalTagihan)} (bunga {rp(l.bungaTotal)}
                {l.biayaAdmin ? ` + admin ${rp(l.biayaAdmin)}` : ""}) · setara {persen(l.bungaTahunan)}%/tahun · sudah
                dibayar {rp(l.dibayar)}
                {l.catatan ? ` · ${l.catatan}` : ""}
              </p>
              <div className="bar">
                <span style={{ width: `${Math.round(l.progres * 100)}%` }} />
              </div>
              <div className="baris-tombol">
                <InputRupiah
                  placeholder="Bayar sebagian"
                  value={bayarInput[l.id] ?? ""}
                  onChange={(nilai) => setBayarInput((b) => ({ ...b, [l.id]: nilai }))}
                />
                <Tombol varian="sekunder" onClick={() => void bayar(l.id, false)} disabled={sibuk}>
                  Bayar
                </Tombol>
                <Tombol onClick={() => void bayar(l.id, true)} disabled={sibuk}>
                  Lunas
                </Tombol>
                <Tombol varian="bahaya" ukuran="kecil" onClick={() => void batal(l.id, l.nama)} disabled={sibuk}>
                  Batal
                </Tombol>
              </div>
            </li>
          ))}
          {!aktif.length ? <li className="muted kecil">Belum ada pinjol aktif.</li> : null}
        </ul>
      </section>

      {selesai.length ? (
        <section className="kartu cn-span">
          <div className="baris-antara">
            <h2>Riwayat</h2>
            <span className="badge">{selesai.length} catatan</span>
          </div>
          <ul className="cn-legend">
            {selesai.map((l) => (
              <li key={l.id}>
                <span className="badge tipis">Pinjol</span>
                <span>
                  <b>{l.nama}</b>
                  <small className="muted kecil">
                    Pokok {rp(l.pokok)} · tenor {l.tenor} {LABEL_TENOR[l.tenorSatuan]}
                  </small>
                </span>
                <b>
                  {rp(l.totalTagihan)} · {l.status === "lunas" ? "lunas" : "dibatalkan"}
                </b>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
