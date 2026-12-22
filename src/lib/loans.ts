import { addDays } from "./parse/date";
import type { BungaPeriode, TenorSatuan } from "./types";

const HARI_PER_PERIODE: Record<BungaPeriode, number> = {
  hari: 1,
  bulan: 30,
  tahun: 365,
};

const PERIODE_PER_TAHUN: Record<BungaPeriode, number> = {
  hari: 365,
  bulan: 12,
  tahun: 1,
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Tambah bulan kalender dengan aman; tanggal 31 menjadi akhir bulan bila perlu. */
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const tahun = Math.floor(total / 12);
  const bulan = ((total % 12) + 12) % 12 + 1;
  const hariMaks = new Date(Date.UTC(tahun, bulan, 0)).getUTCDate();
  return `${tahun}-${pad(bulan)}-${pad(Math.min(d, hariMaks))}`;
}

export interface InputHitungPinjaman {
  pokok: number;
  bungaPersen: number;
  bungaPeriode: BungaPeriode;
  tenor: number;
  tenorSatuan: TenorSatuan;
  biayaAdmin?: number;
  tanggal: string;
}

export interface HitunganPinjaman {
  tenorHari: number;
  bungaTotal: number;
  totalTagihan: number;
  bungaTahunan: number;
  cicilanPerBulan: number;
  jumlahCicilan: number;
  jatuhTempo: string;
}

export interface CicilanPinjaman {
  ke: number;
  jatuhTempo: string;
  nominal: number;
}

export interface InputSimulasiRincian {
  pokok: number;
  tenorBulan: number;
  biayaPencairan: number;
  biayaCicilan: number;
  biayaCicilanSatuan: "perBulan" | "total";
  biayaProteksi: number;
  tanggal: string;
}

export interface HasilSimulasiRincian {
  totalTagihan: number;
  totalBiayaCicilan: number;
  totalBiaya: number;
  danaDiterima: number;
  totalBayar: number;
  cicilan: CicilanPinjaman[];
}

/**
 * Perhitungan pinjaman dengan bunga flat.
 * Bunga dikonversi ke hari bila satuan bunga dan satuan tenor berbeda
 * (1 bulan = 30 hari, 1 tahun = 365 hari).
 */
export function hitungPinjaman(input: InputHitungPinjaman): HitunganPinjaman {
  const pokok = Math.max(0, input.pokok);
  const bungaPersen = Math.max(0, input.bungaPersen);
  const tenor = Math.max(1, Math.trunc(input.tenor));
  const biayaAdmin = Math.max(0, input.biayaAdmin ?? 0);
  const tenorHari = tenor * (input.tenorSatuan === "bulan" ? 30 : 1);
  const jumlahPeriode = tenorHari / HARI_PER_PERIODE[input.bungaPeriode];
  const bungaTotal = Math.round(pokok * (bungaPersen / 100) * jumlahPeriode);
  const totalTagihan = pokok + bungaTotal + biayaAdmin;
  const bulan = Math.max(1, Math.round(tenorHari / 30));
  return {
    tenorHari,
    bungaTotal,
    totalTagihan,
    bungaTahunan: bungaPersen * PERIODE_PER_TAHUN[input.bungaPeriode],
    cicilanPerBulan: Math.round(totalTagihan / bulan),
    jumlahCicilan: bulan,
    jatuhTempo: input.tenorSatuan === "bulan" ? addMonths(input.tanggal, tenor) : addDays(input.tanggal, tenor),
  };
}

/** Jadwal cicilan estimasi: bulanan untuk tenor bulan, proporsional untuk tenor hari. */
export function buatJadwalCicilan(
  input: InputHitungPinjaman,
  hasil: HitunganPinjaman = hitungPinjaman(input),
): CicilanPinjaman[] {
  const n = hasil.jumlahCicilan;
  const dasar = Math.floor(hasil.totalTagihan / n);
  const sisa = hasil.totalTagihan - dasar * n;
  return Array.from({ length: n }, (_, i) => ({
    ke: i + 1,
    jatuhTempo:
      input.tenorSatuan === "bulan"
        ? addMonths(input.tanggal, i + 1)
        : addDays(input.tanggal, Math.round((hasil.tenorHari * (i + 1)) / n)),
    nominal: i === n - 1 ? dasar + sisa : dasar,
  }));
}

/** Simulasi rincian pinjaman model biaya tetap bulanan, sesuai layar rincian aplikasi. */
export function simulasiRincianPinjaman(input: InputSimulasiRincian): HasilSimulasiRincian {
  const tenorBulan = Math.trunc(input.tenorBulan);
  if (!Number.isSafeInteger(input.pokok) || input.pokok <= 0) throw new Error("Pokok pinjaman tidak valid.");
  if (!Number.isInteger(tenorBulan) || tenorBulan < 1 || tenorBulan > 120) throw new Error("Durasi pinjaman tidak valid.");
  for (const biaya of [input.biayaPencairan, input.biayaCicilan, input.biayaProteksi]) {
    if (!Number.isSafeInteger(biaya) || biaya < 0) throw new Error("Biaya pinjaman tidak valid.");
  }
  const totalBiayaCicilan = input.biayaCicilanSatuan === "perBulan" ? input.biayaCicilan * tenorBulan : input.biayaCicilan;
  if (!Number.isSafeInteger(totalBiayaCicilan)) throw new Error("Total simulasi di luar batas aman.");
  const totalTagihan = input.pokok + totalBiayaCicilan + input.biayaProteksi;
  const danaDiterima = input.pokok - input.biayaPencairan;
  if (![totalBiayaCicilan, totalTagihan, danaDiterima].every(Number.isSafeInteger) || danaDiterima < 0) {
    throw new Error("Total simulasi di luar batas aman.");
  }
  const dasar = Math.floor(totalTagihan / tenorBulan);
  const sisa = totalTagihan - dasar * tenorBulan;
  const cicilan = Array.from({ length: tenorBulan }, (_, i) => ({
    ke: i + 1,
    jatuhTempo: addMonths(input.tanggal, i + 1),
    nominal: dasar + (i < sisa ? 1 : 0),
  }));
  return {
    totalTagihan,
    totalBiayaCicilan,
    totalBiaya: totalBiayaCicilan + input.biayaPencairan + input.biayaProteksi,
    danaDiterima,
    totalBayar: totalTagihan,
    cicilan,
  };
}
