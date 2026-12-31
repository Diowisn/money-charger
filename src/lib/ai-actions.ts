/**
 * Aksi keuangan yang boleh diusulkan AI. Semua usulan wajib divalidasi ulang
 * di server dan baru dijalankan setelah pengguna menyetujui.
 */
import { hitungPeriode, periodes, planAktifAtauKosong, nominalItem, hitungWadah } from "./engine";
import { rp } from "./format";
import { hitungPinjaman } from "./loans";
import { norm } from "./parse/pos";
import type { Repo } from "./repo";
import {
  TURUNAN,
  WADAH,
  buatTx,
  type PlanItem,
  type State,
  type Wadah,
} from "./types";
import {
  AksiError,
  batalkanTransaksi,
  bayarDebt,
  bayarLoan,
  nabungGoal,
  simpanRencana,
  tambahTransaksi,
  ubahTransaksi,
} from "./web-actions";

export const USULAN_MS = 10 * 60_000;
export const AKSI_MAKS = 1;

export type AksiAi =
  | {
      jenis: "catat_transaksi";
      tipe: "out" | "in" | "bonus";
      nominal: number;
      tanggal: string;
      label: string | null;
      subPostId: number | null;
      wadah: Wadah | null;
      biayaAdmin: number;
    }
  | {
      jenis: "ubah_rencana";
      sekarang: boolean;
      perubahan: { tipe: PlanItem["tipe"]; subPostId: number | null; nominal: number }[];
    }
  | {
      jenis: "pindah_dana";
      nominal: number;
      dari: Wadah;
      ke: Wadah;
      tanggal: string;
      label: string | null;
    }
  | {
      jenis: "geser_jatah";
      nominal: number;
      dariSubPostId: number;
      keSubPostId: number;
      tanggal: string;
    }
  | { jenis: "bayar_utang"; debtId: number; nominal: number | null }
  | { jenis: "bayar_pinjol"; loanId: number; nominal: number | null }
  | {
      jenis: "ubah_transaksi";
      txId: number;
      nominal: number;
      tanggal: string;
      label: string | null;
      subPostId: number | null;
      accountId: number | null;
      biayaAdmin: number;
      tags: string[];
    }
  | { jenis: "batalkan_transaksi"; txId: number }
  | { jenis: "nabung_target"; goalId: number; nominal: number };

function objek(v: unknown, pesan: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new AksiError(pesan);
  return v as Record<string, unknown>;
}

function bulat(v: unknown, bolehNol = false, nama = "Nominal"): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || !Number.isSafeInteger(n)) {
    throw new AksiError(`${nama} harus bilangan bulat.`);
  }
  if (n < 0 || (!bolehNol && n === 0)) {
    throw new AksiError(bolehNol ? `${nama} tidak boleh negatif.` : `${nama} harus lebih dari 0.`);
  }
  return n;
}

function idAngka(v: unknown, nama: string): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0) {
    throw new AksiError(`${nama} tidak valid.`);
  }
  return n;
}

function tanggalAi(v: unknown, hariIni: string): string {
  if (v === undefined || v === null || v === "") return hariIni;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new AksiError("Tanggal aksi tidak valid.");
  const [y, m, d] = v.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) {
    throw new AksiError("Tanggal aksi tidak valid.");
  }
  if (v > hariIni) throw new AksiError("Tanggal di masa depan ditolak.");
  return v;
}

function wadahSah(v: unknown, nama = "Wadah"): Wadah {
  if (typeof v !== "string" || !(WADAH as readonly string[]).includes(v)) {
    throw new AksiError(`${nama} harus saldo, tabungan, atau investasi.`);
  }
  return v as Wadah;
}

function labelSah(v: unknown): string | null {
  return typeof v === "string" ? v.trim().slice(0, 120) || null : null;
}

function subAktif(state: State, v: unknown): number {
  const id = idAngka(v, "Pos");
  const sub = state.subPosts.find((s) => s.id === id && s.aktif);
  if (!sub) throw new AksiError("Pos tidak ditemukan atau sudah nonaktif.");
  return sub.id;
}

function namaSub(state: State, id: number | null): string {
  if (id === null) return "tanpa pos";
  return state.subPosts.find((s) => s.id === id)?.nama ?? `pos #${id}`;
}

function namaWadah(w: Wadah): string {
  return w === "saldo" ? "Saldo" : w === "tabungan" ? "Tabungan" : "Investasi";
}

function validasiSatu(state: State, mentah: unknown, hariIni: string): AksiAi {
  const raw = objek(mentah, "Aksi AI tidak valid.");
  const jenis = raw.jenis;
  if (typeof jenis !== "string") throw new AksiError("Jenis aksi AI tidak dikenali.");

  if (jenis === "catat_transaksi") {
    const tipe = raw.tipe;
    if (tipe !== "out" && tipe !== "in" && tipe !== "bonus") {
      throw new AksiError("Jenis transaksi AI harus out, in, atau bonus.");
    }
    const nominal = bulat(raw.nominal, false);
    const tanggal = tanggalAi(raw.tanggal, hariIni);
    const label = labelSah(raw.label);
    let subPostId: number | null = null;
    if (raw.subPostId !== undefined && raw.subPostId !== null && raw.subPostId !== "") {
      if (tipe !== "out") throw new AksiError("Pos hanya untuk transaksi pengeluaran.");
      subPostId = subAktif(state, raw.subPostId);
    }
    let wadah: Wadah | null = null;
    if (raw.wadah !== undefined && raw.wadah !== null && raw.wadah !== "") {
      if (tipe === "out") throw new AksiError("Wadah hanya untuk pemasukan atau bonus.");
      wadah = wadahSah(raw.wadah);
    }
    const biayaAdmin =
      raw.biayaAdmin === undefined || raw.biayaAdmin === null || raw.biayaAdmin === ""
        ? 0
        : tipe === "out"
          ? bulat(raw.biayaAdmin, true, "Biaya admin")
          : (() => {
              throw new AksiError("Biaya admin hanya untuk pengeluaran.");
            })();
    return { jenis: "catat_transaksi", tipe, nominal, tanggal, label, subPostId, wadah, biayaAdmin };
  }

  if (jenis === "ubah_rencana") {
    const sekarang = raw.sekarang === true;
    const daftar = Array.isArray(raw.perubahan) ? raw.perubahan : [];
    if (!daftar.length) throw new AksiError("Perubahan rencana kosong.");
    if (daftar.length > 30) throw new AksiError("Terlalu banyak perubahan rencana sekaligus.");
    const unik = new Set<string>();
    const perubahan: Extract<AksiAi, { jenis: "ubah_rencana" }>["perubahan"] = [];
    for (const itemMentah of daftar) {
      const item = objek(itemMentah, "Item perubahan rencana tidak valid.");
      if (item.tipe !== "sub_pos" && item.tipe !== "dd" && item.tipe !== "tabungan" && item.tipe !== "investasi") {
        throw new AksiError("Jenis rencana tidak valid.");
      }
      const nominal = bulat(item.nominal, true);
      let subPostId: number | null = null;
      if (item.tipe === "sub_pos") {
        subPostId = subAktif(state, item.subPostId);
      } else if (item.subPostId !== undefined && item.subPostId !== null && item.subPostId !== "") {
        throw new AksiError("Pos hanya untuk rencana sub_pos.");
      }
      const kunci = item.tipe === "sub_pos" ? `s:${subPostId}` : item.tipe;
      if (unik.has(kunci)) throw new AksiError("Ada pos yang diusulkan lebih dari sekali.");
      unik.add(kunci);
      perubahan.push({ tipe: item.tipe, subPostId, nominal });
    }
    return { jenis: "ubah_rencana", sekarang, perubahan };
  }

  if (jenis === "pindah_dana") {
    const nominal = bulat(raw.nominal, false);
    const dari = wadahSah(raw.dari, "Wadah asal");
    const ke = wadahSah(raw.ke, "Wadah tujuan");
    if (dari === ke) throw new AksiError("Wadah asal dan tujuan harus berbeda.");
    const tanggal = tanggalAi(raw.tanggal, hariIni);
    const label = labelSah(raw.label);
    const w = hitungWadah(state);
    if (dari !== "saldo" && w[dari] < nominal) {
      throw new AksiError(`Isi ${namaWadah(dari)} hanya ${rp(w[dari])}, kurang dari ${rp(nominal)}.`);
    }
    return { jenis: "pindah_dana", nominal, dari, ke, tanggal, label };
  }

  if (jenis === "geser_jatah") {
    const nominal = bulat(raw.nominal, false);
    const dariSubPostId = subAktif(state, raw.dariSubPostId);
    const keSubPostId = subAktif(state, raw.keSubPostId);
    if (dariSubPostId === keSubPostId) throw new AksiError("Pos asal dan tujuan harus berbeda.");
    const tanggal = tanggalAi(raw.tanggal, hariIni);
    const ps = periodes(state);
    if (!ps.length) throw new AksiError("Geser jatah baru bisa dipakai setelah gaji pertama dicatat.");
    const h = hitungPeriode(state, ps, ps[ps.length - 1]);
    const asal = h.pos.find((p) => p.subPostId === dariSubPostId);
    if (!asal || asal.sisa < nominal) {
      throw new AksiError(`Sisa jatah ${asal?.nama ?? namaSub(state, dariSubPostId)} hanya ${rp(asal?.sisa ?? 0)}, tidak cukup untuk digeser ${rp(nominal)}.`);
    }
    return { jenis: "geser_jatah", nominal, dariSubPostId, keSubPostId, tanggal };
  }

  if (jenis === "bayar_utang") {
    const id = idAngka(raw.debtId, "Utang");
    const d = state.debts.find((x) => x.id === id);
    if (!d) throw new AksiError("Catatan piutang/utang tidak ditemukan.");
    if (d.status !== "aktif") throw new AksiError("Catatan piutang/utang ini sudah tidak aktif.");
    const sisa = d.nominal - d.dibayar;
    const nominal =
      raw.nominal === undefined || raw.nominal === null || raw.nominal === ""
        ? null
        : bulat(raw.nominal, false);
    if (nominal !== null && nominal > sisa) {
      throw new AksiError(`Nominal melebihi sisa ${rp(sisa)}.`);
    }
    return { jenis: "bayar_utang", debtId: d.id, nominal };
  }

  if (jenis === "bayar_pinjol") {
    const id = idAngka(raw.loanId, "Pinjol");
    const l = state.loans.find((x) => x.id === id);
    if (!l) throw new AksiError("Catatan pinjol tidak ditemukan.");
    if (l.status !== "aktif") throw new AksiError("Catatan pinjol ini sudah tidak aktif.");
    const sisa = Math.max(0, hitungPinjaman(l).totalTagihan - l.dibayar);
    const nominal =
      raw.nominal === undefined || raw.nominal === null || raw.nominal === ""
        ? null
        : bulat(raw.nominal, false);
    if (nominal !== null && nominal > sisa) {
      throw new AksiError(`Nominal melebihi sisa ${rp(sisa)}.`);
    }
    return { jenis: "bayar_pinjol", loanId: l.id, nominal };
  }

  if (jenis === "ubah_transaksi") {
    const txId = idAngka(raw.txId, "Transaksi");
    const t = state.txs.find((x) => x.id === txId);
    if (!t) throw new AksiError("Transaksi tidak ditemukan.");
    if (t.status !== "berlaku") throw new AksiError("Transaksi yang sudah dibatalkan tidak bisa diubah.");
    if (t.tipe !== "out" && t.tipe !== "in") {
      throw new AksiError("Hanya pemasukan atau pengeluaran yang bisa diubah.");
    }
    const nominal = raw.nominal === undefined || raw.nominal === null ? t.nominal : bulat(raw.nominal, false);
    const tanggal = raw.tanggal === undefined || raw.tanggal === null ? t.tanggal : tanggalAi(raw.tanggal, hariIni);
    if (tanggal > hariIni) throw new AksiError("Tanggal di masa depan ditolak.");
    const label = raw.label === undefined ? t.label : labelSah(raw.label);
    let subPostId: number | null = t.subPostId;
    if (t.tipe === "in") {
      subPostId = null;
    } else if (raw.subPostId !== undefined) {
      subPostId = raw.subPostId === null || raw.subPostId === "" ? null : subAktif(state, raw.subPostId);
    } else if (subPostId !== null) {
      subPostId = state.subPosts.find((s) => s.id === subPostId && s.aktif)?.id ?? null;
    }
    const biayaAdmin =
      t.tipe === "in"
        ? 0
        : raw.biayaAdmin === undefined || raw.biayaAdmin === null
          ? t.biayaAdmin
          : bulat(raw.biayaAdmin, true, "Biaya admin");
    const accountId =
      t.accountId !== null && state.accounts.some((a) => a.id === t.accountId && a.aktif) ? t.accountId : null;
    return {
      jenis: "ubah_transaksi",
      txId: t.id,
      nominal,
      tanggal,
      label,
      subPostId,
      accountId,
      biayaAdmin,
      tags: [...(t.tags ?? [])],
    };
  }

  if (jenis === "batalkan_transaksi") {
    const txId = idAngka(raw.txId, "Transaksi");
    const t = state.txs.find((x) => x.id === txId);
    if (!t) throw new AksiError("Transaksi tidak ditemukan.");
    if (t.status !== "berlaku") throw new AksiError("Transaksi sudah dibatalkan.");
    if (TURUNAN.has(t.tipe)) throw new AksiError("Transaksi turunan dibatalkan bersama induknya.");
    return { jenis: "batalkan_transaksi", txId: t.id };
  }

  if (jenis === "nabung_target") {
    const id = idAngka(raw.goalId, "Target");
    const g = state.goals.find((x) => x.id === id);
    if (!g) throw new AksiError("Target tabungan tidak ditemukan.");
    if (g.status !== "aktif") throw new AksiError("Target tabungan ini sudah tidak aktif.");
    const nominal = bulat(raw.nominal, false);
    return { jenis: "nabung_target", goalId: g.id, nominal };
  }

  throw new AksiError("Jenis aksi AI tidak dikenali.");
}

export function ringkasanAksi(state: State, aksi: AksiAi): string {
  switch (aksi.jenis) {
    case "catat_transaksi": {
      const jenisTx =
        aksi.tipe === "out" ? "pengeluaran" : aksi.tipe === "in" ? "pemasukan" : "bonus";
      const bagian = [`${jenisTx} ${rp(aksi.nominal)}`];
      if (aksi.label) bagian.push(`"${aksi.label}"`);
      if (aksi.tipe === "out") {
        if (aksi.subPostId !== null) bagian.push(`pos ${namaSub(state, aksi.subPostId)}`);
        if (aksi.biayaAdmin > 0) bagian.push(`biaya admin ${rp(aksi.biayaAdmin)}`);
      } else if (aksi.wadah) {
        bagian.push(`ke ${namaWadah(aksi.wadah)}`);
      }
      bagian.push(`tanggal ${aksi.tanggal}`);
      return `Catat ${bagian.join(", ")}`;
    }
    case "ubah_rencana": {
      const aktif = planAktifAtauKosong(state);
      const rincian = aksi.perubahan.map((p) => {
        const nama = p.tipe === "sub_pos" ? namaSub(state, p.subPostId) : p.tipe === "dd" ? "Dana Darurat" : p.tipe === "tabungan" ? "Tabungan" : "Investasi";
        const lama = nominalItem(aktif, p.tipe, p.subPostId);
        return `${nama} ${rp(lama)} -> ${rp(p.nominal)}`;
      });
      return `Ubah rencana (${aksi.sekarang ? "termasuk periode berjalan" : "mulai periode berikutnya"}): ${rincian.join("; ")}`;
    }
    case "pindah_dana":
      return `Pindahkan ${rp(aksi.nominal)} dari ${namaWadah(aksi.dari)} ke ${namaWadah(aksi.ke)}${aksi.label ? ` (${aksi.label})` : ""}, tanggal ${aksi.tanggal}`;
    case "geser_jatah":
      return `Geser jatah ${rp(aksi.nominal)} dari ${namaSub(state, aksi.dariSubPostId)} ke ${namaSub(state, aksi.keSubPostId)} untuk periode ini`;
    case "bayar_utang": {
      const d = state.debts.find((x) => x.id === aksi.debtId);
      if (!d) return "Catat pembayaran piutang/utang";
      const sisa = d.nominal - d.dibayar;
      const bayar = aksi.nominal ?? sisa;
      const label = d.jenis === "piutang" ? "piutang" : "utang";
      return `Catat pembayaran ${label} ${d.nama} ${rp(bayar)}${aksi.nominal === null ? " (lunasi sisa)" : ""}; sisa menjadi ${rp(Math.max(0, sisa - bayar))}`;
    }
    case "bayar_pinjol": {
      const l = state.loans.find((x) => x.id === aksi.loanId);
      if (!l) return "Catat pembayaran pinjol";
      const sisa = Math.max(0, hitungPinjaman(l).totalTagihan - l.dibayar);
      const bayar = aksi.nominal ?? sisa;
      return `Catat pembayaran pinjol ${l.nama} ${rp(bayar)}${aksi.nominal === null ? " (lunasi sisa)" : ""}; sisa menjadi ${rp(Math.max(0, sisa - bayar))}`;
    }
    case "ubah_transaksi": {
      const t = state.txs.find((x) => x.id === aksi.txId);
      const tipe = t?.tipe === "in" ? "pemasukan" : "pengeluaran";
      const bagian = [`${tipe} ${rp(aksi.nominal)}`, `tanggal ${aksi.tanggal}`];
      if (aksi.label) bagian.push(`"${aksi.label}"`);
      if (t?.tipe === "out") {
        bagian.push(`pos ${namaSub(state, aksi.subPostId)}`);
        if (aksi.biayaAdmin > 0) bagian.push(`biaya admin ${rp(aksi.biayaAdmin)}`);
      }
      return `Ubah transaksi #${aksi.txId}: ${bagian.join(", ")}`;
    }
    case "batalkan_transaksi": {
      const t = state.txs.find((x) => x.id === aksi.txId);
      const info = t ? ` (${t.tipe} ${rp(t.nominal)} tgl ${t.tanggal}${t.label ? `, ${t.label}` : ""})` : "";
      return `Batalkan transaksi #${aksi.txId}${info}`;
    }
    case "nabung_target": {
      const g = state.goals.find((x) => x.id === aksi.goalId);
      return `Tabung ${rp(aksi.nominal)} ke target ${g?.nama ?? `#${aksi.goalId}`}`;
    }
  }
}

export function validasiUsulanAi(
  state: State,
  mentah: unknown,
  hariIni: string,
): { aksi: AksiAi; ringkasan: string } {
  const daftar = Array.isArray(mentah) ? mentah : [mentah];
  if (daftar.length === 0) throw new AksiError("Tidak ada aksi yang diusulkan.");
  if (daftar.length > AKSI_MAKS) {
    throw new AksiError("Maksimal satu aksi per usulan. Pecah permintaan menjadi beberapa langkah.");
  }
  const aksi = validasiSatu(state, daftar[0], hariIni);
  return { aksi, ringkasan: ringkasanAksi(state, aksi) };
}

function namaStatus(nominal: number): string {
  return rp(nominal);
}

export async function jalankanAksiAi(r: Repo, hariIni: string, aksi: AksiAi): Promise<string> {
  switch (aksi.jenis) {
    case "catat_transaksi": {
      const { id } = await tambahTransaksi(r, hariIni, {
        tipe: aksi.tipe,
        nominal: aksi.nominal,
        tanggal: aksi.tanggal,
        label: aksi.label,
        subPostId: aksi.subPostId,
        wadah: aksi.wadah,
        biayaAdmin: aksi.biayaAdmin,
      });
      return `Transaksi #${id} tercatat.`;
    }
    case "ubah_rencana": {
      const { versi } = await simpanRencana(r, hariIni, aksi.perubahan, aksi.sekarang);
      return `Rencana versi ${versi} aktif.`;
    }
    case "pindah_dana": {
      const tipe = aksi.ke === "saldo" && aksi.dari !== "saldo" ? "tarik" : "pindah";
      const { id } = await tambahTransaksi(r, hariIni, {
        tipe,
        nominal: aksi.nominal,
        tanggal: aksi.tanggal,
        label: aksi.label,
        wadahAsal: aksi.dari,
        wadahTujuan: aksi.ke,
      });
      return `Pemindahan #${id} tercatat.`;
    }
    case "geser_jatah":
      return r.transaction(async (tx) => {
        const state = await tx.load();
        const ps = periodes(state);
        if (!ps.length) throw new AksiError("Geser jatah baru bisa dipakai setelah gaji pertama dicatat.");
        const h = hitungPeriode(state, ps, ps[ps.length - 1]);
        const asal = h.pos.find((p) => p.subPostId === aksi.dariSubPostId);
        if (!asal || asal.sisa < aksi.nominal) {
          throw new AksiError(`Sisa jatah ${asal?.nama ?? namaSub(state, aksi.dariSubPostId)} hanya ${rp(asal?.sisa ?? 0)}, tidak cukup untuk digeser ${rp(aksi.nominal)}.`);
        }
        const id = await tx.insertTx(
          buatTx({
            tipe: "geser",
            nominal: aksi.nominal,
            subPostId: aksi.dariSubPostId,
            subPostIdTujuan: aksi.keSubPostId,
            tanggal: hariIni,
          }),
        );
        return `Geser jatah #${id} tercatat.`;
      });
    case "bayar_utang": {
      const hasil = await bayarDebt(r, aksi.debtId, aksi.nominal);
      return hasil.lunas ? `Utang/piutang lunas (sisa ${namaStatus(hasil.sisa)}).` : `Pembayaran tercatat, sisa ${namaStatus(hasil.sisa)}.`;
    }
    case "bayar_pinjol": {
      const hasil = await bayarLoan(r, aksi.loanId, aksi.nominal);
      return hasil.lunas ? `Pinjol lunas (sisa ${namaStatus(hasil.sisa)}).` : `Pembayaran tercatat, sisa ${namaStatus(hasil.sisa)}.`;
    }
    case "ubah_transaksi": {
      const { id } = await ubahTransaksi(r, hariIni, {
        id: aksi.txId,
        tanggal: aksi.tanggal,
        nominal: aksi.nominal,
        label: aksi.label,
        tags: aksi.tags,
        subPostId: aksi.subPostId,
        accountId: aksi.accountId,
        biayaAdmin: aksi.biayaAdmin,
      });
      return `Transaksi #${id} diperbarui.`;
    }
    case "batalkan_transaksi":
      return batalkanTransaksi(r, aksi.txId);
    case "nabung_target": {
      const hasil = await nabungGoal(r, aksi.goalId, aksi.nominal);
      return hasil.selesai
        ? `Target tercapai (terkumpul ${namaStatus(hasil.terkumpul)}).`
        : `Terkumpul ${namaStatus(hasil.terkumpul)}.`;
    }
  }
}

/** Ringkasan data yang dibutuhkan AI untuk menyusun aksi yang valid. */
export function susunKonteksAksi(state: State): string {
  const baris: string[] = ["DATA AKSI (gunakan ID persis dari daftar ini):"];
  const w = hitungWadah(state);
  baris.push(`Wadah saat ini: Saldo ${rp(w.saldo)}, Tabungan ${rp(w.tabungan)}, Investasi ${rp(w.investasi)}.`);

  const rencana = planAktifAtauKosong(state);
  baris.push(`Rencana aktif: ${rencana.nama} (total ${rp(rencana.items.reduce((s, i) => s + i.nominal, 0))}).`);
  for (const item of rencana.items) {
    if (item.tipe === "sub_pos") {
      baris.push(`- Rencana pos id=${item.subPostId} ${namaSub(state, item.subPostId)}: ${rp(item.nominal)}`);
    } else {
      baris.push(`- Rencana ${item.tipe}: ${rp(item.nominal)}`);
    }
  }

  baris.push("Pos aktif:");
  for (const s of state.subPosts.filter((x) => x.aktif)) {
    const g = state.groups.find((x) => x.id === s.groupId)?.nama ?? "?";
    baris.push(`- id=${s.id} ${s.nama} (${g})`);
  }

  if (state.accounts.length) {
    baris.push("Dompet:");
    for (const a of state.accounts.filter((x) => x.aktif)) {
      baris.push(`- id=${a.id} ${a.nama} tipe=${a.tipe}`);
    }
  }

  const utang = state.debts.filter((d) => d.status === "aktif");
  if (utang.length) {
    baris.push("Piutang/utang aktif:");
    for (const d of utang) {
      baris.push(`- id=${d.id} ${d.jenis} ${d.nama}: sisa ${rp(d.nominal - d.dibayar)}`);
    }
  }

  const pinjol = state.loans.filter((l) => l.status === "aktif");
  if (pinjol.length) {
    baris.push("Pinjol aktif:");
    for (const l of pinjol) {
      const sisa = Math.max(0, hitungPinjaman(l).totalTagihan - l.dibayar);
      baris.push(`- id=${l.id} ${l.nama}: sisa ${rp(sisa)}`);
    }
  }

  const goals = state.goals.filter((g) => g.status === "aktif");
  if (goals.length) {
    baris.push("Target tabungan aktif:");
    for (const g of goals) {
      baris.push(`- id=${g.id} ${g.nama}: ${rp(g.terkumpul)} dari ${rp(g.targetNominal)}`);
    }
  }

  const tx = state.txs.filter((t) => t.status === "berlaku" && !TURUNAN.has(t.tipe)).slice(-20);
  if (tx.length) {
    baris.push("Transaksi terbaru (id, tanggal, tipe, nominal, pos, label):");
    for (const t of tx) {
      baris.push(`- id=${t.id} ${t.tanggal} ${t.tipe} ${rp(t.nominal)} ${t.subPostId ? namaSub(state, t.subPostId) : "-"}${t.label ? ` ${t.label}` : ""}`);
    }
  }

  if (state.txs.some((t) => t.status === "berlaku" && t.tipe === "gaji")) {
    baris.push("Catatan: mencatat gaji tidak tersedia lewat aksi AI; arahkan pengguna memakai perintah gaji masuk.");
  }
  return baris.join("\n");
}

/** True bila teks tampak seperti permintaan mengubah data keuangan. */
export function inginAksi(teks: string): boolean {
  const n = norm(teks);
  if (!n) return false;
  return /\b(pindah\w*|tarik\w*|ubah\w*|ganti\w*|atur\b|geser\w*|bayar\w*|lunasi\w*|catat\w*|tambah(jatah|rencana|anggaran|pos)|hapus\w*|batalkan|batalin|nabung\w*|alokasi\w*|kurangi|naikkan|turunkan|jadikan|set)\b/.test(
    n,
  );
}
