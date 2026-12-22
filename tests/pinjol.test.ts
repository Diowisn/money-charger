import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { bangunDashboard } from "../src/lib/dashboard";
import { susunKonteksInsight } from "../src/lib/insight";
import { addMonths, buatJadwalCicilan, hitungPinjaman, simulasiRincianPinjaman } from "../src/lib/loans";
import { MemRepo } from "../src/lib/mem-repo";
import { postLoan } from "../src/modules/finance/controller";
import {
  AksiError,
  batalkanLoan,
  bayarLoan,
  tambahDebt,
  tambahLoan,
} from "../src/lib/web-actions";

const HARI = "2026-01-15";

describe("perhitungan pinjol", () => {
  it("mensimulasikan format rincian screenshot: pokok, biaya pencairan, biaya cicilan, dan proteksi", () => {
    const h = simulasiRincianPinjaman({
      pokok: 500_000,
      tenorBulan: 3,
      biayaPencairan: 0,
      biayaCicilan: 27_000,
      biayaCicilanSatuan: "total",
      biayaProteksi: 4_500,
      tanggal: "2026-12-21",
    });
    expect(h).toMatchObject({
      totalTagihan: 531_500,
      totalBiayaCicilan: 27_000,
      totalBiaya: 31_500,
      danaDiterima: 500_000,
      totalBayar: 531_500,
    });
    expect(h.cicilan.map((c) => c.nominal)).toEqual([177_167, 177_167, 177_166]);
    expect(h.cicilan.map((c) => c.jatuhTempo)).toEqual(["2027-01-21", "2027-02-21", "2027-03-21"]);
  });

  it("jadwal bunga flat membagi tagihan habis dengan cicilan bulanan", () => {
    const input = {
      pokok: 500_000,
      bungaPersen: 2,
      bungaPeriode: "bulan" as const,
      tenor: 3,
      tenorSatuan: "bulan" as const,
      tanggal: "2026-12-21",
    };
    const hasil = hitungPinjaman(input);
    const jadwal = buatJadwalCicilan(input, hasil);
    expect(jadwal.map((c) => c.nominal).reduce((a, b) => a + b, 0)).toBe(hasil.totalTagihan);
    expect(jadwal).toHaveLength(3);
  });

  it("menolak simulasi biaya melebihi nominal aman", () => {
    expect(() => simulasiRincianPinjaman({
      pokok: Number.MAX_SAFE_INTEGER,
      tenorBulan: 3,
      biayaPencairan: 0,
      biayaCicilan: 100,
      biayaCicilanSatuan: "perBulan",
      biayaProteksi: 0,
      tanggal: HARI,
    })).toThrow("Total simulasi di luar batas aman.");
  });

  it("menghitung bunga harian dan jatuh tempo hari", () => {
    const h = hitungPinjaman({
      pokok: 1_000_000,
      bungaPersen: 0.3,
      bungaPeriode: "hari",
      tenor: 14,
      tenorSatuan: "hari",
      biayaAdmin: 0,
      tanggal: HARI,
    });
    expect(h).toMatchObject({
      tenorHari: 14,
      bungaTotal: 42_000,
      totalTagihan: 1_042_000,
      bungaTahunan: 109.5,
      jatuhTempo: "2026-01-29",
    });
  });

  it("menghitung bunga bulanan, biaya admin, dan akhir bulan", () => {
    const h = hitungPinjaman({
      pokok: 2_000_000,
      bungaPersen: 2,
      bungaPeriode: "bulan",
      tenor: 3,
      tenorSatuan: "bulan",
      biayaAdmin: 50_000,
      tanggal: "2026-01-31",
    });
    expect(h).toMatchObject({
      bungaTotal: 120_000,
      totalTagihan: 2_170_000,
      bungaTahunan: 24,
      jatuhTempo: "2026-04-30",
      cicilanPerBulan: 723_333,
    });
  });

  it("mengonversi tenor hari saat bunga memakai satuan bulan", () => {
    const h = hitungPinjaman({
      pokok: 1_000_000,
      bungaPersen: 2,
      bungaPeriode: "bulan",
      tenor: 15,
      tenorSatuan: "hari",
      tanggal: HARI,
    });
    expect(h.bungaTotal).toBe(10_000);
    expect(h.totalTagihan).toBe(1_010_000);
    expect(h.bungaTahunan).toBe(24);
  });

  it("menghitung bunga tahunan dan tenor bulan lintas tahun", () => {
    const h = hitungPinjaman({
      pokok: 1_200_000,
      bungaPersen: 10,
      bungaPeriode: "tahun",
      tenor: 6,
      tenorSatuan: "bulan",
      tanggal: "2026-08-31",
    });
    // 6 bulan = 180 hari dari 365 hari.
    expect(h.tenorHari).toBe(180);
    expect(h.bungaTotal).toBe(Math.round(1_200_000 * 0.1 * (180 / 365)));
    expect(h.bungaTahunan).toBe(10);
    expect(h.jatuhTempo).toBe("2027-02-28");
    expect(h.cicilanPerBulan).toBe(Math.round(h.totalTagihan / 6));
  });

  it("tidak mengenakan bunga saat bunga nol dan tetap menambah biaya admin", () => {
    const h = hitungPinjaman({
      pokok: 500_000,
      bungaPersen: 0,
      bungaPeriode: "bulan",
      tenor: 2,
      tenorSatuan: "bulan",
      biayaAdmin: 25_000,
      tanggal: "2026-01-31",
    });
    expect(h.bungaTotal).toBe(0);
    expect(h.totalTagihan).toBe(525_000);
    expect(h.bungaTahunan).toBe(0);
    expect(h.cicilanPerBulan).toBe(262_500);
    expect(h.jatuhTempo).toBe("2026-03-31");
  });

  it("mengestimasi cicilan bulanan untuk tenor harian panjang", () => {
    const h = hitungPinjaman({
      pokok: 1_000_000,
      bungaPersen: 0,
      bungaPeriode: "bulan",
      tenor: 365,
      tenorSatuan: "hari",
      tanggal: HARI,
    });
    // 365 hari mendekati 12 bulan (1 bulan = 30 hari), bukan 13.
    expect(h.jatuhTempo).toBe("2027-01-15");
    expect(h.cicilanPerBulan).toBe(Math.round(1_000_000 / 12));
  });

  it("menambah bulan kalender dengan aman untuk akhir bulan dan tahun kabisat", () => {
    expect(addMonths("2024-01-31", 1)).toBe("2024-02-29");
    expect(addMonths("2025-01-31", 1)).toBe("2025-02-28");
    expect(addMonths("2026-12-31", 2)).toBe("2027-02-28");
    expect(addMonths("2024-02-29", 12)).toBe("2025-02-28");
  });
});

describe("pinjol web", () => {
  it("menambah, membayar sebagian, lalu melunasi pinjol", async () => {
    const repo = new MemRepo();
    const { id } = await tambahLoan(repo, HARI, {
      nama: "Kredivo",
      pokok: 1_000_000,
      bungaPersen: 0.3,
      bungaPeriode: "hari",
      tenor: 14,
      tenorSatuan: "hari",
      biayaAdmin: 0,
      tanggal: HARI,
    });
    let hasil = await bayarLoan(repo, id, 500_000);
    expect(hasil).toEqual({ sisa: 542_000, lunas: false });
    hasil = await bayarLoan(repo, id, null);
    expect(hasil).toEqual({ sisa: 0, lunas: true });
    const state = await repo.load();
    expect(state.loans.find((l) => l.id === id)).toMatchObject({ status: "lunas", dibayar: 1_042_000 });
  });

  it("menolak pembayaran melebihi sisa dan bisa membatalkan pinjol", async () => {
    const repo = new MemRepo();
    const { id } = await tambahLoan(repo, HARI, {
      nama: "AdaPundi",
      pokok: 500_000,
      bungaPersen: 2,
      bungaPeriode: "bulan",
      tenor: 1,
      tenorSatuan: "bulan",
      tanggal: HARI,
    });
    await expect(bayarLoan(repo, id, 600_000)).rejects.toBeInstanceOf(AksiError);
    await batalkanLoan(repo, id);
    expect((await repo.load()).loans.find((l) => l.id === id)!.status).toBe("batal");
  });

  it("memasukkan pinjol dan utang lain ke prioritas serta kekayaan bersih", async () => {
    const repo = new MemRepo();
    await tambahDebt(repo, HARI, {
      jenis: "utang",
      nama: "Budi",
      nominal: 50_000,
      tanggal: HARI,
      jatuhTempo: "2026-01-20",
    });
    await tambahLoan(repo, HARI, {
      nama: "Kredivo",
      pokok: 1_000_000,
      bungaPersen: 0.3,
      bungaPeriode: "hari",
      tenor: 14,
      tenorSatuan: "hari",
      tanggal: HARI,
    });
    const d = bangunDashboard(await repo.load(), HARI);
    expect(d.pinjol).toHaveLength(1);
    expect(d.pinjol[0].totalTagihan).toBe(1_042_000);
    expect(d.pinjolRingkasan).toMatchObject({
      jumlahAktif: 1,
      totalPokok: 1_000_000,
      totalBunga: 42_000,
      totalSisa: 1_042_000,
      totalUtangLain: 50_000,
      totalUtang: 1_092_000,
    });
    expect(d.prioritasUtang.map((p) => p.id)).toEqual(["pinjol-1", "utang-1"]);
    expect(d.dompet.utang).toBe(1_092_000);
    expect(d.dompet.netWorth).toBe(-1_092_000);
    expect(d.ringkasan.pinjolAktif).toBe(1_042_000);
    expect(d.ringkasan.totalUtang).toBe(1_092_000);
  });

  it("tetap membangun dashboard tanpa rencana, pos, atau dompet", async () => {
    const repo = new MemRepo();
    await tambahDebt(repo, HARI, {
      jenis: "utang",
      nama: "Budi",
      nominal: 50_000,
      tanggal: HARI,
    });
    await tambahLoan(repo, HARI, {
      nama: "Kredivo",
      pokok: 1_000_000,
      bungaPersen: 0.3,
      bungaPeriode: "hari",
      tenor: 14,
      tenorSatuan: "hari",
      tanggal: HARI,
    });
    const state = await repo.load();
    state.plans = [];
    state.groups = [];
    state.subPosts = [];
    state.aliases = [];
    const d = bangunDashboard(state, HARI);
    expect(d.bolehSetup).toBe(true);
    expect(d.rencana).toBeNull();
    expect(d.ringkasan.totalRencana).toBe(0);
    expect(d.ringkasan.totalUtang).toBe(1_092_000);
    expect(d.pinjol[0].bungaTotal).toBe(42_000);
    expect(d.dompet.utang).toBe(1_092_000);
    expect(d.dompet.netWorth).toBe(-1_092_000);
    expect(d.prioritasUtang.map((p) => p.id)).toEqual(["pinjol-1", "utang-1"]);
  });

  it("mendahulukan utang yang lewat tempo", async () => {
    const repo = new MemRepo();
    await tambahDebt(repo, HARI, {
      jenis: "utang",
      nama: "Budi",
      nominal: 50_000,
      tanggal: "2026-01-01",
      jatuhTempo: "2026-01-10",
    });
    await tambahLoan(repo, HARI, {
      nama: "Kredivo",
      pokok: 1_000_000,
      bungaPersen: 0.3,
      bungaPeriode: "hari",
      tenor: 14,
      tenorSatuan: "hari",
      tanggal: HARI,
    });
    const d = bangunDashboard(await repo.load(), HARI);
    expect(d.prioritasUtang[0]).toMatchObject({ id: "utang-1", alasan: "Lewat tempo" });
  });

  it("menghitung lewat tempo pinjol tanpa terpengaruh utang lain", async () => {
    const repo = new MemRepo();
    await tambahDebt(repo, HARI, {
      jenis: "utang",
      nama: "Budi",
      nominal: 50_000,
      tanggal: "2026-01-01",
      jatuhTempo: "2026-01-10",
    });
    await tambahLoan(repo, HARI, {
      nama: "Kredivo",
      pokok: 1_000_000,
      bungaPersen: 0,
      bungaPeriode: "bulan",
      tenor: 1,
      tenorSatuan: "bulan",
      tanggal: HARI,
    });
    let d = bangunDashboard(await repo.load(), HARI);
    expect(d.pinjolRingkasan.lewatTempo).toBe(0);
    expect(d.prioritasUtang.find((p) => p.id === "utang-1")?.lewatTempo).toBe(true);

    await tambahLoan(repo, HARI, {
      nama: "AdaPundi",
      pokok: 500_000,
      bungaPersen: 0,
      bungaPeriode: "bulan",
      tenor: 5,
      tenorSatuan: "hari",
      tanggal: "2026-01-05",
    });
    d = bangunDashboard(await repo.load(), HARI);
    expect(d.pinjolRingkasan.lewatTempo).toBe(1);
  });

  it("memisahkan pinjol aktif, lunas, dan batal dari total kewajiban", async () => {
    const repo = new MemRepo();
    const a = await tambahLoan(repo, HARI, {
      nama: "Kredivo",
      pokok: 1_000_000,
      bungaPersen: 0,
      bungaPeriode: "bulan",
      tenor: 1,
      tenorSatuan: "bulan",
      tanggal: HARI,
    });
    await tambahLoan(repo, HARI, {
      nama: "AdaPundi",
      pokok: 500_000,
      bungaPersen: 0,
      bungaPeriode: "bulan",
      tenor: 1,
      tenorSatuan: "bulan",
      tanggal: HARI,
    });
    const c = await tambahLoan(repo, HARI, {
      nama: "Batal",
      pokok: 300_000,
      bungaPersen: 0,
      bungaPeriode: "bulan",
      tenor: 1,
      tenorSatuan: "bulan",
      tanggal: HARI,
    });
    await bayarLoan(repo, a.id, null);
    await batalkanLoan(repo, c.id);

    const d = bangunDashboard(await repo.load(), HARI);
    expect(d.pinjol.map((l) => l.nama)).toEqual(["AdaPundi", "Kredivo"]);
    expect(d.pinjol.find((l) => l.id === a.id)?.status).toBe("lunas");
    expect(d.pinjolRingkasan).toMatchObject({
      jumlahAktif: 1,
      totalPokok: 500_000,
      totalSisa: 500_000,
      totalUtang: 500_000,
    });
    expect(d.pinjolRingkasan.jatuhTempoTerdekat).toBe("2026-02-15");
    expect(d.ringkasan.totalUtang).toBe(500_000);
    expect(d.dompet.netWorth).toBe(-500_000);
  });

  it("menyertakan ringkasan pinjol di konteks asisten", async () => {
    const repo = new MemRepo();
    await tambahLoan(repo, HARI, {
      nama: "Kredivo",
      pokok: 1_000_000,
      bungaPersen: 0.3,
      bungaPeriode: "hari",
      tenor: 14,
      tenorSatuan: "hari",
      tanggal: HARI,
    });
    const d = bangunDashboard(await repo.load(), HARI);
    const konteks = susunKonteksInsight(d);
    expect(konteks).toContain("pinjol aktif");
    expect(konteks).toContain("Pinjol Kredivo");
    expect(konteks).toContain("Rp1.042.000");
  });
});

describe("validasi pinjol", () => {
  const dasar = {
    nama: "Kredivo",
    pokok: 1_000_000,
    bungaPersen: 0.3,
    bungaPeriode: "hari" as const,
    tenor: 14,
    tenorSatuan: "hari" as const,
    biayaAdmin: 0,
    tanggal: HARI,
  };

  it("menolak nama kosong, nominal tidak sah, dan tanggal masa depan", async () => {
    const repo = new MemRepo();
    const kasus = [
      { nama: "   " },
      { pokok: 0 },
      { pokok: -1 },
      { pokok: 10.5 },
      { pokok: Number.MAX_SAFE_INTEGER + 1 },
      { bungaPersen: -1 },
      { bungaPersen: 1001 },
      { bungaPersen: Number.NaN },
      { tenor: 0 },
      { tenor: 1.5 },
      { tenor: 3651 },
      { bungaPeriode: "minggu" },
      { tenorSatuan: "tahun" },
      { biayaAdmin: -1 },
      { tanggal: "2026-01-16" },
      { tanggal: "2026-02-30" },
    ];
    for (const patch of kasus) {
      await expect(tambahLoan(repo, HARI, { ...dasar, ...patch } as Parameters<typeof tambahLoan>[2])).rejects.toBeInstanceOf(
        AksiError,
      );
    }
    expect((await repo.load()).loans).toHaveLength(0);
  });

  it("menolak total tagihan yang melewati batas bilangan bulat aman", async () => {
    const repo = new MemRepo();
    await expect(
      tambahLoan(repo, HARI, {
        ...dasar,
        pokok: 9_000_000_000_000_000,
        bungaPersen: 1000,
        bungaPeriode: "tahun",
        tenor: 12,
        tenorSatuan: "bulan",
      }),
    ).rejects.toBeInstanceOf(AksiError);
    expect((await repo.load()).loans).toHaveLength(0);
  });

  it("menolak pembayaran tidak sah, catatan tidak ada, dan catatan tidak aktif", async () => {
    const repo = new MemRepo();
    const { id } = await tambahLoan(repo, HARI, dasar);
    await expect(bayarLoan(repo, 9999, 10_000)).rejects.toBeInstanceOf(AksiError);
    for (const nominal of [0, -1, 10.5, 1_042_001, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(bayarLoan(repo, id, nominal)).rejects.toBeInstanceOf(AksiError);
    }
    await batalkanLoan(repo, id);
    await expect(bayarLoan(repo, id, 10_000)).rejects.toBeInstanceOf(AksiError);
    await expect(batalkanLoan(repo, 9999)).rejects.toBeInstanceOf(AksiError);
  });

  it("mempertahankan saldo dan status saat transaksi gagal", async () => {
    const repo = new MemRepo();
    const { id } = await tambahLoan(repo, HARI, dasar);
    await bayarLoan(repo, id, 42_000);
    await expect(bayarLoan(repo, id, 2_000_000)).rejects.toBeInstanceOf(AksiError);
    const loan = (await repo.load()).loans.find((l) => l.id === id)!;
    expect(loan.dibayar).toBe(42_000);
    expect(loan.status).toBe("aktif");
  });

  it("endpoint pinjol menolak permintaan tanpa sesi", async () => {
    const res = await postLoan(
      new NextRequest("https://app.example/api/loans", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ aksi: "tambah" }),
      }),
    );
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({ ok: false });
  });
});
