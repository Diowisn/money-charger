import type { ReactElement } from "react";
import { IkonAsisten, IkonImpor, IkonKunci, IkonLaporan, IkonOtomatis, IkonPos, IkonRencana, IkonWawasan, IkonPanah } from "./ikon";
import type { Tab } from "./tipe";

const GRUP: { judul: string; item: [Tab, string, string, (p: { aktif: boolean }) => ReactElement][] }[] = [
  {
    judul: "Keuangan",
    item: [
      ["pos", "Saldo awal & pos", "Atur saldo awal, tabungan, investasi, dan pos pengeluaran.", IkonPos],
      ["rencana", "Gaji pokok", "Sesuaikan dasar rencana bulanan.", IkonRencana],
    ],
  },
  {
    judul: "Notifikasi & otomatisasi",
    item: [
      ["wawasan", "Digest wawasan", "Atur ringkasan wawasan berkala.", IkonWawasan],
      ["laporan", "Laporan terjadwal", "Atur jadwal kirim laporan keuangan.", IkonLaporan],
      ["otomatis", "Transaksi email otomatis", "Hubungkan email untuk pencatatan otomatis.", IkonOtomatis],
    ],
  },
  {
    judul: "Integrasi",
    item: [
      ["laporan", "Google Sheets", "Hubungkan dan sinkronkan data keuangan.", IkonLaporan],
      ["otomatis", "Gmail", "Kelola sumber email transaksi otomatis.", IkonOtomatis],
    ],
  },
  {
    judul: "Asisten & AI",
    item: [["asisten", "Review AI", "Atur pemeriksaan dan bantuan berbasis AI.", IkonAsisten]],
  },
  {
    judul: "Tampilan & data",
    item: [
      ["profil", "Tema & data", "Ubah tema, ekspor data, dan kelola cache.", IkonImpor],
    ],
  },
  {
    judul: "Akun & keamanan",
    item: [["ubah-profil", "Profil & keamanan", "Kelola profil, password, 2FA, dan sesi perangkat.", IkonKunci]],
  },
];

export function Pengaturan({ navigasi }: { navigasi: (tab: Tab) => void }) {
  return (
    <div className="cn-halaman">
      {GRUP.map((grup) => (
        <section className="kartu cn-span" key={grup.judul}>
          <div className="baris-antara">
            <h2>{grup.judul}</h2>
            <span className="badge">{grup.item.length}</span>
          </div>
          <div className="cn-pengaturan">
            {grup.item.map(([tab, judul, deskripsi, Ikon]) => (
              <button key={`${grup.judul}-${judul}`} type="button" onClick={() => navigasi(tab)}>
                <Ikon aktif={false} />
                <span className="cn-menu-teks">
                  <b>{judul}</b>
                  <small className="muted kecil">{deskripsi}</small>
                </span>
                <IkonPanah />
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
