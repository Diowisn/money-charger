import { beforeEach, describe, expect, it } from "vitest";
import {
  inginAksi,
  jalankanAksiAi,
  susunKonteksAksi,
  validasiUsulanAi,
  type AksiAi,
} from "@/lib/ai-actions";
import { hitungWadah } from "@/lib/engine";
import { tanganiPesan, type Deps } from "@/lib/handler";
import type { InsightClient } from "@/lib/insight";
import { MemRepo } from "@/lib/mem-repo";
import type { State } from "@/lib/types";
import { tambahTransaksi } from "@/lib/web-actions";

const OWNER = "628111";
const HARI = "2026-11-05";

let repo: MemRepo;
let seq = 0;

beforeEach(() => {
  repo = new MemRepo([OWNER]);
  seq = 0;
});

describe("validasi usulan aksi AI", () => {
  let state: State;
  const usulDari = (mentah: unknown, hariIni = HARI) => validasiUsulanAi(state, mentah, hariIni);
  beforeEach(async () => {
    state = await repo.load();
  });

  it("menerima catat_transaksi pengeluaran dengan pos aktif dan merangkumnya", () => {
    const sub = state.subPosts.find((s) => s.aktif)!;
    const r = usulDari({
      jenis: "catat_transaksi",
      tipe: "out",
      nominal: 25_000,
      tanggal: HARI,
      label: "kopi",
      subPostId: sub.id,
      wadah: null,
      biayaAdmin: 1_000,
    });
    expect(r.aksi).toMatchObject({ jenis: "catat_transaksi", nominal: 25_000, subPostId: sub.id });
    expect(r.ringkasan).toContain("Catat pengeluaran Rp25.000");
    expect(r.ringkasan).toContain(sub.nama);
    expect(r.ringkasan).toContain("biaya admin Rp1.000");
  });

  it("menolak nominal tidak valid, jenis asing, dan tanggal masa depan", () => {
    const dasar = { jenis: "catat_transaksi", tipe: "out", nominal: 10_000, tanggal: HARI };
    expect(() => usulDari({ ...dasar, nominal: 0 })).toThrow(/lebih dari 0/);
    expect(() => usulDari({ ...dasar, nominal: -5 })).toThrow();
    expect(() => usulDari({ ...dasar, nominal: "abc" })).toThrow(/bilangan bulat/);
    expect(() => usulDari({ ...dasar, tanggal: "2026-11-06" })).toThrow(/masa depan/);
    expect(() => usulDari({ ...dasar, jenis: "transfer_bebas" })).toThrow(/tidak dikenali/);
    expect(() => usulDari({ ...dasar, tipe: "gaji" })).toThrow(/out, in, atau bonus/);
    expect(() => usulDari({ ...dasar, subPostId: 99999 })).toThrow(/Pos tidak ditemukan/);
    expect(() => usulDari([dasar, dasar])).toThrow(/Maksimal satu aksi/);
    expect(() => usulDari([])).toThrow(/Tidak ada aksi/);
  });

  it("menolak pindah dana melebihi isi wadah dan wadah sama", () => {
    expect(() =>
      usulDari({ jenis: "pindah_dana", nominal: 50_000, dari: "tabungan", ke: "saldo", tanggal: HARI }),
    ).toThrow(/Tabungan hanya Rp0/);
    expect(() =>
      usulDari({ jenis: "pindah_dana", nominal: 50_000, dari: "saldo", ke: "saldo", tanggal: HARI }),
    ).toThrow(/harus berbeda/);
  });

  it("memvalidasi perubahan rencana unik dan pos aktif", () => {
    const sub = state.subPosts.find((s) => s.aktif)!;
    const r = usulDari({
      jenis: "ubah_rencana",
      sekarang: true,
      perubahan: [
        { tipe: "sub_pos", subPostId: sub.id, nominal: 50_000 },
        { tipe: "tabungan", subPostId: null, nominal: 100_000 },
      ],
    });
    expect(r.ringkasan).toContain("termasuk periode berjalan");
    expect(r.ringkasan).toContain(sub.nama);
    expect(() =>
      usulDari({
        jenis: "ubah_rencana",
        sekarang: false,
        perubahan: [
          { tipe: "sub_pos", subPostId: sub.id, nominal: 50_000 },
          { tipe: "sub_pos", subPostId: sub.id, nominal: 60_000 },
        ],
      }),
    ).toThrow(/lebih dari sekali/);
    expect(() =>
      usulDari({ jenis: "ubah_rencana", sekarang: false, perubahan: [] }),
    ).toThrow(/kosong/);
  });

  it("memeriksa batas pembayaran utang/pinjol dan target tabungan", async () => {
    const debtId = await repo.addDebt({
      jenis: "utang",
      nama: "Teman",
      nominal: 100_000,
      dibayar: 0,
      tanggal: HARI,
      jatuhTempo: null,
      catatan: null,
    });
    const goalId = await repo.addGoal({
      nama: "Dana",
      targetNominal: 500_000,
      terkumpul: 0,
      tanggal: HARI,
      targetTanggal: null,
      catatan: null,
    });
    state = await repo.load();

    const r = usulDari({ jenis: "bayar_utang", debtId, nominal: null });
    expect(r.aksi).toMatchObject({ jenis: "bayar_utang", debtId, nominal: null });
    expect(r.ringkasan).toContain("lunasi sisa");
    expect(() => usulDari({ jenis: "bayar_utang", debtId, nominal: 200_000 })).toThrow(/melebihi sisa/);
    expect(() => usulDari({ jenis: "bayar_pinjol", loanId: 12345, nominal: 1000 })).toThrow(/tidak ditemukan/);
    expect(() => usulDari({ jenis: "nabung_target", goalId, nominal: 0 })).toThrow(/lebih dari 0/);
  });

  it("menyusun konteks aksi berisi ID pos, wadah, dan transaksi", async () => {
    const sub = state.subPosts.find((s) => s.aktif)!;
    await repo.setConfig("saldo_awal", "150000");
    const { id } = await tambahTransaksi(repo, HARI, {
      tipe: "out",
      nominal: 20_000,
      tanggal: HARI,
      label: "makan",
      subPostId: sub.id,
    });
    const konteks = susunKonteksAksi(await repo.load());
    expect(konteks).toContain(`id=${sub.id} ${sub.nama}`);
    expect(konteks).toContain("Wadah saat ini");
    expect(konteks).toContain(`Transaksi terbaru`);
    expect(konteks).toContain(`id=${id}`);
  });
});

describe("eksekusi aksi AI setelah disetujui", () => {
  it("mencatat transaksi, memindahkan dana, dan mengubah/membatalkan transaksi", async () => {
    await repo.setConfig("saldo_awal", "100000");
    // Pindah tabungan -> saldo butuh isi tabungan
    await repo.setConfig("tabungan_awal", "80000");
    const state0 = await repo.load();
    const pindah = validasiUsulanAi(
      state0,
      { jenis: "pindah_dana", nominal: 50_000, dari: "tabungan", ke: "saldo", tanggal: HARI, label: "tarik" },
      HARI,
    ).aksi;
    await jalankanAksiAi(repo, HARI, pindah);
    expect(hitungWadah(await repo.load())).toMatchObject({ saldo: 150_000, tabungan: 30_000 });

    const sub = state0.subPosts.find((s) => s.aktif)!;
    const catat = validasiUsulanAi(
      state0,
      {
        jenis: "catat_transaksi",
        tipe: "out",
        nominal: 20_000,
        tanggal: HARI,
        label: "kopi",
        subPostId: sub.id,
        wadah: null,
        biayaAdmin: 2_000,
      },
      HARI,
    ).aksi;
    await jalankanAksiAi(repo, HARI, catat);
    const setelahCatat = await repo.load();
    const tx = setelahCatat.txs.find((t) => t.label === "kopi")!;
    expect(tx).toMatchObject({ tipe: "out", nominal: 20_000, biayaAdmin: 2_000, subPostId: sub.id });
    expect(hitungWadah(setelahCatat).saldo).toBe(128_000);

    const ubah = validasiUsulanAi(
      setelahCatat,
      {
        jenis: "ubah_transaksi",
        txId: tx.id,
        nominal: 25_000,
        tanggal: HARI,
        label: "kopi susu",
        subPostId: sub.id,
        biayaAdmin: 2_000,
      },
      HARI,
    ).aksi;
    await jalankanAksiAi(repo, HARI, ubah);
    expect((await repo.load()).txs.find((t) => t.id === tx.id)).toMatchObject({ nominal: 25_000, label: "kopi susu" });

    const batal = validasiUsulanAi(
      await repo.load(),
      { jenis: "batalkan_transaksi", txId: tx.id },
      HARI,
    ).aksi;
    await jalankanAksiAi(repo, HARI, batal);
    expect((await repo.load()).txs.find((t) => t.id === tx.id)?.status).toBe("batal");
  });

  it("mengubah rencana, membayar utang, dan menabung target", async () => {
    const state0 = await repo.load();
    const sub = state0.subPosts.find((s) => s.aktif)!;
    const rencana = validasiUsulanAi(
      state0,
      { jenis: "ubah_rencana", sekarang: false, perubahan: [{ tipe: "sub_pos", subPostId: sub.id, nominal: 75_000 }] },
      HARI,
    ).aksi;
    await jalankanAksiAi(repo, HARI, rencana);
    const state1 = await repo.load();
    const aktif = state1.plans.find((p) => p.status === "aktif")!;
    expect(aktif.items.find((i) => i.subPostId === sub.id)?.nominal).toBe(75_000);

    const debtId = await repo.addDebt({
      jenis: "utang",
      nama: "Teman",
      nominal: 100_000,
      dibayar: 0,
      tanggal: HARI,
      jatuhTempo: null,
      catatan: null,
    });
    const goalId = await repo.addGoal({
      nama: "Liburan",
      targetNominal: 200_000,
      terkumpul: 0,
      tanggal: HARI,
      targetTanggal: null,
      catatan: null,
    });
    const state2 = await repo.load();
    const bayar = validasiUsulanAi(state2, { jenis: "bayar_utang", debtId, nominal: 40_000 }, HARI).aksi;
    await jalankanAksiAi(repo, HARI, bayar);
    expect((await repo.load()).debts.find((d) => d.id === debtId)).toMatchObject({ dibayar: 40_000, status: "aktif" });
    const nabung = validasiUsulanAi(await repo.load(), { jenis: "nabung_target", goalId, nominal: 50_000 }, HARI).aksi;
    await jalankanAksiAi(repo, HARI, nabung);
    expect((await repo.load()).goals.find((g) => g.id === goalId)?.terkumpul).toBe(50_000);
  });
});

describe("alur persetujuan aksi AI di WhatsApp", () => {
  const at = (iso: string, jam = 12) => {
    const [y, m, d] = iso.split("-").map(Number);
    return Date.UTC(y, m - 1, d, jam - 7, 0);
  };
  async function kirim(
    teks: string,
    tgl: string,
    opts: { insight?: InsightClient; now?: number } = {},
  ) {
    const deps: Deps = { ai: null, insight: opts.insight, now: () => opts.now ?? at(tgl) };
    const hasil = await tanganiPesan(repo, deps, {
      id: `wamid.${++seq}`,
      from: OWNER,
      type: "text",
      text: teks,
      timestampMs: at(tgl),
    });
    return hasil?.balasan ?? "";
  }
  async function mulai() {
    await kirim("setup 17/10 saldo 300rb tabungan 100rb investasi 0", "2026-10-17");
    await kirim("gaji masuk 1.8 juta", "2026-10-31");
  }
  const aksiKeluar: AksiAi = {
    jenis: "catat_transaksi",
    tipe: "out",
    nominal: 25_000,
    tanggal: "2026-11-02",
    label: "kopi",
    subPostId: 1,
    wadah: null,
    biayaAdmin: 0,
  };
  const insightUsul = (aksi: unknown[]): InsightClient => ({
    tanya: async () => "jawaban cadangan",
    usul: async () => ({ jawaban: "Saya usulkan mencatat pengeluaran kopi.", aksi }),
  });

  it("membuat usulan dulu, lalu menjalankan setelah balasan ya", async () => {
    await mulai();
    const before = (await repo.load()).txs.length;
    const r1 = await kirim("tanya catat kopi 25rb", "2026-11-02", { insight: insightUsul([aksiKeluar]) });
    expect(r1).toContain("Usulan aksi");
    expect(r1).toContain('Balas "ya"');
    expect((await repo.load()).txs.length).toBe(before);

    const r2 = await kirim("ya", "2026-11-02");
    expect(r2).toContain("Usulan disetujui dan dijalankan");
    const state = await repo.load();
    expect(state.txs.length).toBe(before + 1);
    expect(state.txs.some((t) => t.label === "kopi" && t.nominal === 25_000 && t.sumber === "kaku")).toBe(true);
  });

  it("membatalkan usulan tanpa mengubah data", async () => {
    await mulai();
    const before = (await repo.load()).txs.length;
    await kirim("tanya catat kopi 25rb", "2026-11-02", { insight: insightUsul([aksiKeluar]) });
    expect(await kirim("batal", "2026-11-02")).toContain("ditolak");
    expect((await repo.load()).txs.length).toBe(before);
  });

  it("menolak usulan yang kedaluwarsa", async () => {
    await mulai();
    const before = (await repo.load()).txs.length;
    await kirim("tanya catat kopi 25rb", "2026-11-02", {
      insight: insightUsul([aksiKeluar]),
      now: at("2026-11-02"),
    });
    const r = await kirim("ya", "2026-11-02", { now: at("2026-11-02") + 11 * 60_000 });
    expect(r).toContain("kedaluwarsa");
    expect((await repo.load()).txs.length).toBe(before);
  });

  it("memberi tahu bila usulan AI ditolak validasi server", async () => {
    await mulai();
    const r = await kirim("tanya catat kopi 25rb", "2026-11-02", {
      insight: insightUsul([{ ...aksiKeluar, nominal: -100 }]),
    });
    expect(r).toContain("ditolak sistem");
  });

  it("kalimat bebas berisi permintaan aksi memakai jalur usulan", async () => {
    await mulai();
    const sebelum = hitungWadah(await repo.load());
    const r = await kirim("tolong pindahkan 50rb dari tabungan ke saldo", "2026-11-02", {
      insight: insightUsul([
        { jenis: "pindah_dana", nominal: 50_000, dari: "tabungan", ke: "saldo", tanggal: "2026-11-02", label: null },
      ]),
    });
    expect(r).toContain("Usulan aksi");
    expect(r).toContain("Pindahkan Rp50.000 dari Tabungan ke Saldo");
    expect(hitungWadah(await repo.load())).toEqual(sebelum);
    const ok = await kirim("ya", "2026-11-02");
    expect(ok).toContain("Usulan disetujui");
    expect(hitungWadah(await repo.load())).toEqual({
      ...sebelum,
      tabungan: sebelum.tabungan - 50_000,
      saldo: sebelum.saldo + 50_000,
    });
  });

  it("fungsi inginAksi tidak menganggap pertanyaan biasa sebagai aksi", () => {
    expect(inginAksi("pos apa yang paling boros?")).toBe(false);
    expect(inginAksi("tadi naik ojol 15rb")).toBe(false);
    expect(inginAksi("pindahkan 50rb ke tabungan")).toBe(true);
    expect(inginAksi("batalkan transaksi terakhir")).toBe(true);
  });
});
