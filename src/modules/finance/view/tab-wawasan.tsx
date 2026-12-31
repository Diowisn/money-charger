import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Tombol } from "@/components/tombol";
import type { DashboardData } from "@/lib/dashboard";
import { rp } from "./format";
import type { Kirim } from "./tipe";

type CatatanAi = Record<string, string>;

function CatatanKartu({ teks, sibuk }: { teks?: string; sibuk: boolean }) {
  return (
    <p className={`wawasan-catatan${sibuk ? " memuat" : ""}`} aria-live="polite">
      <span className="wawasan-catatan-ikon" aria-hidden="true" />
      {teks || (sibuk ? "AI sedang membaca data…" : "Catatan AI belum tersedia.")}
    </p>
  );
}

function AnalisisAi({ data, children }: { data: DashboardData; children: (catatan: CatatanAi, sibuk: boolean) => ReactNode }) {
  const [catatan, setCatatan] = useState<CatatanAi>({});
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState("");
  const [ulang, setUlang] = useState(0);
  const signature = useMemo(() => JSON.stringify({
    hariIni: data.hariIni, periode: data.periode, ringkasan: data.ringkasan,
    tren: data.tren, sisaAman: data.sisaAman, wawasan: data.wawasan,
    perubahan: data.perubahanKategori, digestAktif: data.pengaturan.digestAktif,
  }), [data]);

  useEffect(() => {
    let batal = false;
    const timer = window.setTimeout(async () => {
      setCatatan({});
      setSibuk(true);
      setGalat("");
      try {
        const res = await fetch("/api/insight", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tanpaAksi: true,
            pertanyaan:
              "Kembalikan JSON valid saja, tanpa markdown, dengan kunci string: kesehatan, proyeksi, tabungan, peringatan, anomali, faktor, langganan, kategori. Isi tiap nilai 1 kalimat pendek yang khusus menjelaskan card terkait. Sebut hanya fakta yang didukung DATA; bila tidak ada temuan, tulis 'Belum ada data cukup untuk kesimpulan.' Jangan ulang angka card dan jangan memberi nasihat umum.",
          }),
        });
        const hasil = (await res.json().catch(() => ({}))) as { ok?: boolean; jawaban?: string; error?: string };
        if (res.status === 401) { window.location.href = "/login"; return; }
        if (!res.ok || !hasil.ok || !hasil.jawaban) throw new Error(hasil.error ?? "Analisis AI gagal dimuat.");
        const bersih = hasil.jawaban.trim().replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
        let isi: unknown;
        try {
          isi = JSON.parse(bersih);
        } catch {
          throw new Error("Format analisis AI tidak valid.");
        }
        if (!isi || typeof isi !== "object" || Array.isArray(isi)) throw new Error("Format analisis AI tidak valid.");
        if (!batal) setCatatan(Object.fromEntries(Object.entries(isi).filter(([, nilai]) => typeof nilai === "string")) as CatatanAi);
      } catch (error) {
        if (!batal) setGalat(error instanceof Error ? error.message : "Tidak bisa menghubungi server.");
      } finally {
        if (!batal) setSibuk(false);
      }
    }, 500);
    return () => { batal = true; window.clearTimeout(timer); };
  }, [signature, ulang]);

  return <>
    {galat ? <section className="kartu cn-span"><div className="baris-antara"><h2>Analisis AI</h2><Tombol varian="sekunder" disabled={sibuk} onClick={() => setUlang((nilai) => nilai + 1)}>Coba lagi</Tombol></div><p className="merah kecil">{galat}</p></section> : null}
    {children(catatan, sibuk)}
  </>;
}

export function Wawasan({ data, kirim, sibuk }: { data: DashboardData; kirim: Kirim; sibuk: boolean }) {
  const w = data.wawasan;
  const kategori = data.perubahanKategori;

  return (
    <div className="cn-halaman cn-analisis">
      <AnalisisAi data={data}>{(catatan, aiSibuk) => <>
      <header className="wawasan-heading cn-span">
        <div>
          <p className="eyebrow">PUSAT KEUANGAN</p>
          <h1>Analisis keuangan</h1>
          <p className="muted">Lihat kesehatan finansial, proyeksi, dan hal yang perlu diperhatikan.</p>
        </div>
        <span className={`badge wawasan-status${aiSibuk ? " memuat" : ""}`} aria-live="polite">
          <span className="wawasan-status-dot" aria-hidden="true" /> {aiSibuk ? "AI menganalisis" : "Ringkasan periode ini"}
        </span>
      </header>

      <article className="saldo-kartu cn-span wawasan-hero">
        <div className="saldo-teks">
          <p className="saldo-label">Kesehatan finansial</p>
          <p className="saldo-angka">{w.label}</p>
          <p className="saldo-sub">Dihitung dari anggaran, tabungan, dana darurat, dan arus saldo.</p>
          <CatatanKartu teks={catatan.kesehatan} sibuk={aiSibuk} />
        </div>
        <div
          className="skor-bulat terang"
          style={{ background: `conic-gradient(#c8f58a ${w.skor * 3.6}deg, rgba(255,255,255,.18) 0)` }}
          role="img"
          aria-label={`Skor kesehatan finansial ${w.skor} dari 100`}
        >
          <div>
            <b>{w.skor}</b>
            <span>/100</span>
          </div>
        </div>
      </article>

      <div className="stat-row cn-span wawasan-metrik">
        <article className="stat-kartu">
          <p className="stat-label">Proyeksi pengeluaran</p>
          <p className="angka">{rp(w.proyeksiPengeluaran)}</p>
          <p className="muted kecil">Kecepatan belanja sampai hari ini</p>
          <CatatanKartu teks={catatan.proyeksi} sibuk={aiSibuk} />
        </article>
        <article className="stat-kartu">
          <p className="stat-label">Proyeksi saldo akhir</p>
          <p className={`angka ${w.proyeksiSaldo < 0 ? "delta-naik" : "delta-turun"}`}>{rp(w.proyeksiSaldo)}</p>
          <p className="muted kecil">Jika pola belanja berlanjut</p>
        </article>
        <article className="stat-kartu">
          <p className="stat-label">Rasio tabungan</p>
          <p className="angka">{Math.round(w.rasioTabungan * 100)}%</p>
          <p className="muted kecil">Bagian dari total rencana</p>
          <CatatanKartu teks={catatan.tabungan} sibuk={aiSibuk} />
        </article>
      </div>

      <section className="kartu wawasan-panel wawasan-peringatan">
        <div className="baris-antara">
          <h2>Peringatan</h2>
          <span className={`badge ${w.peringatan.length ? "tipe-out" : "hijau"}`}>
            {w.peringatan.length ? `${w.peringatan.length} hal` : "Aman"}
          </span>
        </div>
        <ul className="cn-daftar-pil">
          {w.peringatan.map((item) => (
            <li key={item}>{item}</li>
          ))}
          {!w.peringatan.length ? <li className="muted kecil">Tidak ada peringatan penting saat ini.</li> : null}
        </ul>
        <CatatanKartu teks={catatan.peringatan} sibuk={aiSibuk} />
      </section>

      <section className="kartu wawasan-panel">
        <div className="baris-antara">
          <h2>Anomali &amp; kebocoran</h2>
          <span className={`badge ${w.anomali.length ? "tipe-out" : "hijau"}`}>
            {w.anomali.length ? `${w.anomali.length} temuan` : "Tidak ada"}
          </span>
        </div>
        <ul className="cn-daftar-pil">
          {w.anomali.map((item) => (
            <li key={item}>{item}</li>
          ))}
          {!w.anomali.length ? <li className="muted kecil">Belum ada anomali menonjol.</li> : null}
        </ul>
        <CatatanKartu teks={catatan.anomali} sibuk={aiSibuk} />
      </section>

      <section className="kartu wawasan-panel">
        <h2>Yang perlu diperhatikan</h2>
        <ul className="cn-daftar-pil">
          {w.faktor.map((faktor) => (
            <li key={faktor}>{faktor}</li>
          ))}
        </ul>
        <CatatanKartu teks={catatan.faktor} sibuk={aiSibuk} />
      </section>

      <section className="kartu">
        <div className="baris-antara">
          <h2>Langganan terdeteksi</h2>
          <span className="badge">{rp(w.totalLangganan)}/bulan</span>
        </div>
        <ul className="cn-legend">
          {w.langganan.map((item) => (
            <li key={`${item.nama}-${item.terakhir}`}>
              <span className="avatar-uang masuk">{(item.nama.trim().charAt(0) || "?").toUpperCase()}</span>
              <span>
                {item.nama}
                <small className="muted kecil blok">Terakhir {item.terakhir} · berikutnya {item.perkiraanBerikut}</small>
              </span>
              <b>{rp(item.nominal)}</b>
            </li>
          ))}
          {!w.langganan.length ? (
            <li className="muted kecil">Belum ada pola langganan bulanan yang terdeteksi.</li>
          ) : null}
        </ul>
        <CatatanKartu teks={catatan.langganan} sibuk={aiSibuk} />
      </section>

      <section className="kartu">
        <div className="baris-antara">
          <h2>Digest WhatsApp</h2>
          <span className={`badge ${data.pengaturan.digestAktif ? "hijau" : ""}`}>
            {data.pengaturan.digestAktif ? "Aktif" : "Mati"}
          </span>
        </div>
        <p className="muted kecil">
          Ringkasan mingguan dan peringatan anggaran/tagihan dikirim ke nomor WhatsApp pemilik yang terverifikasi.
        </p>
        <Tombol
          varian="sekunder"
          onClick={() => void kirim("/api/pengaturan", "POST", { digestAktif: !data.pengaturan.digestAktif })}
          disabled={sibuk}
        >
          {data.pengaturan.digestAktif ? "Matikan digest" : "Aktifkan digest"}
        </Tombol>
      </section>

      <section className="kartu">
        <h2>Perubahan kategori</h2>
        <ul className="cn-legend">
          {kategori.map((item) => (
            <li key={item.nama}>
              <span className={`badge ${item.delta > 0 ? "tipe-out" : "hijau"}`}>{item.delta > 0 ? "Naik" : "Turun"}</span>
              <span>{item.nama}</span>
              <b className={item.delta > 0 ? "delta-naik" : "delta-turun"}>
                {item.delta > 0 ? "+" : ""}{rp(item.delta)}
              </b>
            </li>
          ))}
          {!kategori.length ? <li className="muted kecil">Belum ada perubahan yang menonjol.</li> : null}
        </ul>
        <CatatanKartu teks={catatan.kategori} sibuk={aiSibuk} />
      </section>
      </>}</AnalisisAi>
    </div>
  );
}
