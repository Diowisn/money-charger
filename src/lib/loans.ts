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
  jatuhTempo: string;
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
    jatuhTempo: input.tenorSatuan === "bulan" ? addMonths(input.tanggal, tenor) : addDays(input.tanggal, tenor),
  };
}
