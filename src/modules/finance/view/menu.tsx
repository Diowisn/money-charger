import type { ReactElement } from "react";
import {
  IkonAsisten,
  IkonImpor,
  IkonKunci,
  IkonLaporan,
  IkonOtomatis,
  IkonPos,
  IkonProfil,
  IkonPinjol,
  IkonPiutang,
  IkonRekap,
  IkonRencana,
  IkonRingkasan,
  IkonTambah,
  IkonTarget,
  IkonTransaksi,
  IkonWawasan,
} from "./ikon";
import type { Tab } from "./tipe";

export const MENU_LAIN: [Tab, string, (p: { aktif: boolean }) => ReactElement][] = [
  ["asisten", "Tanya Asisten", IkonAsisten],
  ["pos", "Pos pengeluaran", IkonPos],
  ["dompet", "Dompet & kekayaan", IkonRekap],
  ["piutang", "Piutang & utang", IkonPiutang],
  ["pinjol", "Pinjol", IkonPinjol],
  ["target", "Target tabungan", IkonTarget],
  ["otomatis", "Transaksi otomatis", IkonOtomatis],
  ["impor", "Impor mutasi CSV", IkonImpor],
  ["laporan", "Laporan", IkonLaporan],
  ["pengaturan", "Pengaturan", IkonKunci],
];

export const MENU_SAMPING: [Tab, string, (p: { aktif: boolean }) => ReactElement][] = [
  ["ringkasan", "Beranda", IkonRingkasan],
  ["riwayat", "Transaksi", IkonTransaksi],
  ["rekap", "Rekap", IkonRekap],
  ["laporan", "Laporan", IkonLaporan],
  ["wawasan", "Analisis", IkonWawasan],
  ["catat", "Catat transaksi", IkonTambah],
  ["rencana", "Rencana bulanan", IkonRencana],
  ...MENU_LAIN,
];

export const MENU_IDENTITAS: [Tab, string, (p: { aktif: boolean }) => ReactElement][] = [
  ["profil", "Profil saya", IkonProfil],
  ["ubah-profil", "Edit profil", IkonProfil],
];

export const MENU_LAINNYA: [Tab, string, (p: { aktif: boolean }) => ReactElement][] = [
  ["rencana", "Rencana bulanan", IkonRencana],
  ...MENU_LAIN,
  ["profil", "Profil saya", IkonProfil],
];

export const TAB_IDENTITAS = new Set<Tab>(["profil", "ubah-profil"]);
export const TAB_UTAMA = new Set<Tab>(["ringkasan", "riwayat", "rekap", "wawasan"]);

export const JUDUL_TAB: Record<Tab, string> = {
  ringkasan: "Beranda",
  rencana: "Rencana bulanan",
  catat: "Transaksi",
  riwayat: "Transaksi",
  rekap: "Rekap",
  laporan: "Laporan",
  wawasan: "Analisis",
  profil: "Profil saya",
  "ubah-profil": "Edit profil",
  pos: "Pos pengeluaran",
  dompet: "Dompet & kekayaan",
  keluarga: "Keluarga & akses",
  piutang: "Piutang & utang",
  pinjol: "Pinjol",
  target: "Target tabungan",
  otomatis: "Transaksi otomatis",
  impor: "Impor mutasi CSV",
  asisten: "Tanya Asisten",
  pengaturan: "Pengaturan",
  lainnya: "Lainnya",
};

export function indukTab(tab: Tab): Tab {
  if (tab === "ubah-profil") return "profil";
  if (TAB_IDENTITAS.has(tab) || tab === "lainnya" || TAB_UTAMA.has(tab)) return "ringkasan";
  return "lainnya";
}
