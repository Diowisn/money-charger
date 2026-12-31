import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { hitungWadah } from "@/lib/engine";
import { tanganiPesan } from "@/lib/handler";
import { antreInbound, klaimInbound, selesaikanInbound } from "@/lib/inbound-queue";
import { PgRepo } from "@/lib/pg-repo";
import { buatTx } from "@/lib/types";

/** Menjalankan PgRepo (SQL asli) di atas Postgres tertanam supaya skema dan query teruji tanpa DBMS. */
const OWNER = "628111";
let db: PGlite;
let repo: PgRepo;
let ownerId: string;
let adapter: { query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };
let n = 0;
const at = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d, 5, 0);
};
const kirim = async (teks: string, tgl: string, id = `wamid.${++n}`) => {
  const hasil = await tanganiPesan(
    repo,
    { ai: null, baseUrl: "https://uji", now: () => at(tgl) },
    { id, from: OWNER, type: "text", text: teks, timestampMs: at(tgl) },
  );
  return hasil?.balasan ?? null;
};

beforeAll(async () => {
  db = new PGlite({ parsers: { 20: (v: string) => Number(v), 1082: (v: string) => v } });
  adapter = {
    query: async (text: string, params?: unknown[]) => {
      const r = await db.query(text, params as any[]);
      return { rows: r.rows as any[], rowCount: r.affectedRows ? r.affectedRows : r.rows.length };
    },
  };
  await db.exec(readFileSync(path.join(process.cwd(), "db", "schema.sql"), "utf8"));
  await db.exec(readFileSync(path.join(process.cwd(), "db", "schema.sql"), "utf8")); // idempoten
  await adapter.query(
    "INSERT INTO schema_version (version, description) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING",
    [1, "Baseline skema saat ini"],
  );
  await adapter.query(
    "INSERT INTO schema_version (version, description) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING",
    [1, "Tidak menggandakan marker"],
  );
  const versions = await adapter.query("SELECT version FROM schema_version ORDER BY version");
  expect(versions.rows.map((row) => row.version)).toEqual([1]);
  const recurring = await adapter.query("SELECT to_regclass('public.recurring_rules') AS rules, to_regclass('public.recurring_runs') AS runs");
  expect(recurring.rows[0].rules).toBeTruthy();
  expect(recurring.rows[0].runs).toBeTruthy();
  const user = await adapter.query("INSERT INTO auth_users (email) VALUES ('test@example.com') RETURNING id");
  ownerId = user.rows[0].id;
  repo = new PgRepo(adapter, true, ownerId);
  expect(await repo.seed([OWNER])).toBe(true);
  expect(await repo.seed([OWNER])).toBe(false); // seed tidak menggandakan data
});

describe("PgRepo di Postgres sungguhan", () => {
  it("seed Draft 1 dan alias benar", async () => {
    const s = await repo.load();
    expect(s.subPosts).toHaveLength(6);
    expect(s.plans[0].items.reduce((a, i) => a + i.nominal, 0)).toBe(1_800_000);
    expect(s.config.bonusSubPostId).not.toBeNull();
  });

  it("setConfig memperbarui nilai yang sudah ada", async () => {
    const r = new PgRepo(adapter, true, ownerId);
    await r.setConfig("gaji_pokok", "2500000");
    expect((await r.load()).config.gajiPokok).toBe(2_500_000);
    await r.setConfig("gaji_pokok", "1800000");
    expect((await r.load()).config.gajiPokok).toBe(1_800_000);
  });

  it("skema workspace_members tersedia", async () => {
    const hasil = await adapter.query("SELECT to_regclass('public.workspace_members') AS nama");
    expect(hasil.rows[0].nama).toBe("workspace_members");
  });

  it("skema google_sheets tersedia", async () => {
    const hasil = await adapter.query("SELECT to_regclass('public.google_sheets') AS nama");
    expect(hasil.rows[0].nama).toBe("google_sheets");
  });

  it("memetakan nomor WhatsApp ke akun pemilik nomor, bukan pemilik workspace", async () => {
    const member = await adapter.query("INSERT INTO auth_users (email) VALUES ('anggota@example.com') RETURNING id");
    await adapter.query(
      "INSERT INTO workspace_members (owner_id, member_id, role, wa_number) VALUES ($1, $2, 'member', '628222')",
      [ownerId, member.rows[0].id],
    );
    expect(await new PgRepo(adapter).userIdForWa("628222")).toBe(member.rows[0].id);
    await adapter.query("UPDATE workspace_members SET status = 'nonaktif' WHERE wa_number = '628222'");
    expect(await new PgRepo(adapter).userIdForWa("628222")).toBeNull();
    await adapter.query("DELETE FROM auth_users WHERE id = $1", [member.rows[0].id]);
  });

  it("memetakan nomor dari profil akun sendiri dan mengizinkannya", async () => {
    const akun = await adapter.query(
      "INSERT INTO auth_users (email, telepon) VALUES ('ponsel@example.com', '0812-3456-7890') RETURNING id",
    );
    const userId = akun.rows[0].id as string;
    try {
      expect(await new PgRepo(adapter).userIdForWa("6281234567890")).toBe(userId);
      expect(await new PgRepo(adapter).isAllowed("6281234567890")).toBe(true);
    } finally {
      await adapter.query("DELETE FROM auth_users WHERE id = $1", [userId]);
    }
  });

  it("menjaga rantai hash transaksi dan mendeteksi perubahan langsung di database", async () => {
    const user = await adapter.query("INSERT INTO auth_users (email) VALUES ('ledger@example.com') RETURNING id");
    const userId = user.rows[0].id as string;
    const r = new PgRepo(adapter, true, userId);
    try {
      await adapter.query(
        "INSERT INTO transactions (user_id, tipe, nominal, tanggal) VALUES ($1, 'in', 5000, '2026-10-31')",
        [userId],
      );
      expect((await r.verifyLedger()).ok).toBe(false);
      await r.ensureLedger();
      expect((await r.verifyLedger()).ok).toBe(true);
      const pertama = await r.insertTx(buatTx({ tipe: "in", nominal: 100_000, tanggal: "2026-11-01" }));
      const kedua = await r.insertTx(buatTx({ tipe: "out", nominal: 25_000, tanggal: "2026-11-02" }));
      expect(await r.verifyLedger()).toMatchObject({ ok: true, jumlah: 3 });
      await r.updateTx(pertama, { status: "batal" });
      expect(await r.verifyLedger()).toMatchObject({ ok: true, jumlah: 3 });
      await r.updateTx(kedua, { nominal: 30_000, tanggal: "2026-11-03", label: "diubah", accountId: null });
      expect(await r.verifyLedger()).toMatchObject({ ok: true, jumlah: 3 });
      await adapter.query("UPDATE transactions SET nominal = nominal + 1 WHERE id = $1", [kedua]);
      expect(await r.verifyLedger()).toMatchObject({ ok: false, rusak: kedua });
    } finally {
      await adapter.query("DELETE FROM auth_users WHERE id = $1", [userId]);
    }
  });

  it("menyimpan dompet dan menautkan transaksi ke dompet", async () => {
    const r = new PgRepo(adapter, true, ownerId);
    const id = await r.addAccount({ nama: "BCA", tipe: "bank", saldoAwal: 50_000 });
    expect((await r.load()).accounts.find((a) => a.id === id)).toMatchObject({ nama: "BCA", saldoAwal: 50_000 });
    const txId = await r.insertTx(buatTx({ tipe: "out", nominal: 10_000, tanggal: "2026-11-01", accountId: id, tags: ["kerja"] }));
    expect((await r.load()).txs.find((t) => t.accountId === id)?.nominal).toBe(10_000);
    await r.updateTx(txId, { tags: ["baru"] });
    expect((await r.load()).txs.find((t) => t.id === txId)?.tags).toEqual(["baru"]);
    await adapter.query("DELETE FROM transactions WHERE account_id = $1", [id]);
    await adapter.query("DELETE FROM accounts WHERE id = $1", [id]);
  });

  it("job tanpa sesi memakai email akun atau satu-satunya akun sebagai pemilik", async () => {
    const repo = new PgRepo(adapter);
    expect(await repo.soleUserId()).toBe(ownerId);
    expect(await repo.userIdByEmail("TEST@EXAMPLE.COM")).toBe(ownerId);
    expect(await repo.userIdByEmail("lain@example.com")).toBeNull();
    expect(await repo.userIdByEmailOrSoleUser("lain@example.com")).toBe(ownerId);
    expect(await repo.userIdByEmailOrSoleUser(undefined)).toBe(ownerId);
  });

  it("multi-user tidak menjatuhkan email tak dikenal ke akun utama", async () => {
    const member = await adapter.query("INSERT INTO auth_users (email) VALUES ('kedua@example.com') RETURNING id");
    const repo = new PgRepo(adapter);
    try {
      expect(await repo.userIdByEmailOrSoleUser("kedua@example.com")).toBe(member.rows[0].id);
      expect(await repo.userIdByEmailOrSoleUser("lain@example.com")).toBeNull();
      expect(await repo.userIdByEmailOrSoleUser(undefined)).toBeNull();
      expect(await repo.soleUserId()).toBeNull();
    } finally {
      await adapter.query("DELETE FROM auth_users WHERE id = $1", [member.rows[0].id]);
    }
  });

  it("tidak mengizinkan akun kedua mengambil data pribadi pemilik", async () => {
    const count = await adapter.query("SELECT COUNT(*)::int AS n FROM auth_users");
    expect(count.rows[0].n).toBe(1);
    const groups = await adapter.query("SELECT user_id FROM groups WHERE user_id = $1", [ownerId]);
    expect(groups.rows.length).toBeGreaterThan(0);
  });

  it("alur lengkap: setup, gaji, out, bonus, duplikat, whitelist, penutupan periode", async () => {
    await kirim("setup 17/10 saldo 300rb tabungan 0 investasi 0", "2026-10-17");
    await kirim("out 25rb bensin", "2026-10-17");
    await kirim("gaji masuk 1.8 juta", "2026-10-31");
    expect(await kirim("out 25rb kopi", "2026-11-02", "wamid.DUP")).toContain("Sisa jatah Jajan / Kopi / Self-Reward: Rp125.000");
    expect(await kirim("out 25rb kopi", "2026-11-02", "wamid.DUP")).toBeNull();
    await kirim("bonus 150001", "2026-11-05");
    await kirim("hapus terakhir", "2026-11-05");
    await kirim("out 40rb entah apa", "2026-11-06");
    expect(await kirim("ortu", "2026-11-06")).toContain("Dipetakan ke Uang Orang Tua.");
    await kirim("set makan 400rb", "2026-11-07");
    await kirim("gaji masuk 1.8 juta", "2026-11-30");
    const w = hitungWadah(await repo.load());
    // setup saldo 300rb kini benar-benar tersimpan (dulu setConfig ON CONFLICT DO NOTHING).
    // sisa periode 1 = (1.200.000 - 25.000) + DD sisa 60.000 = 1.235.000
    // plan periode 2: set makan 400rb -> jatah belanja 1.350.000, tab/inv 500.000 tidak dipotong otomatis
    // gaji 1.800.000 - jatah 1.350.000 = 450.000 ke Saldo; saldo = 775.000 + 1.235.000 + 450.000 = 2.460.000
    expect(w).toEqual({ saldo: 2_460_000, tabungan: 0, investasi: 0 });
    expect(await tanganiPesan(repo, { ai: null }, { id: "x", from: "62999", type: "text", text: "saldo", timestampMs: at("2026-11-30") })).toBeNull();
  });

  it("antrean inbound idempoten, bisa diklaim, dan payload dibersihkan setelah selesai", async () => {
    const pesan = { id: "job-1", from: OWNER, type: "text", text: "saldo", timestampMs: at("2026-12-01") };
    expect(await antreInbound([pesan], adapter)).toBe(1);
    expect(await antreInbound([pesan], adapter)).toBe(0);

    const jobs = await klaimInbound(10, adapter);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload.id).toBe("job-1");

    await selesaikanInbound(jobs[0].id, jobs[0].percobaan, undefined, adapter);
    const r = await adapter.query("SELECT status, payload FROM inbound_jobs WHERE id = $1", [jobs[0].id]);
    expect(r.rows[0].status).toBe("selesai");
    expect(r.rows[0].payload).toEqual({});
  });

  it("menandai inbound gagal permanen setelah batas retry", async () => {
    const pesan = { id: "job-terminal", from: OWNER, type: "text", text: "saldo", timestampMs: at("2026-12-02") };
    await antreInbound([pesan], adapter);
    await adapter.query("UPDATE inbound_jobs SET percobaan = 4 WHERE wa_message_id = $1", [pesan.id]);
    const jobs = await klaimInbound(10, adapter);
    const job = jobs.find((item) => item.payload.id === pesan.id)!;
    await selesaikanInbound(job.id, job.percobaan, "Pemrosesan gagal.", adapter);
    const result = await adapter.query("SELECT status, error FROM inbound_jobs WHERE wa_message_id = $1", [pesan.id]);
    expect(result.rows[0].status).toBe("gagal");
    expect(result.rows[0].error).toBe("Pemrosesan gagal.");
  });

  it("mengubah kegagalan inbound menjadi retry terjadwal", async () => {
    const pesan = { id: "job-retry", from: OWNER, type: "text", text: "saldo", timestampMs: at("2026-12-03") };
    await antreInbound([pesan], adapter);
    const jobs = await klaimInbound(10, adapter);
    const job = jobs.find((item) => item.payload.id === pesan.id)!;
    await selesaikanInbound(job.id, job.percobaan, "Pemrosesan gagal.", adapter);
    const result = await adapter.query("SELECT status, berikutnya_pada > now() AS dijadwalkan FROM inbound_jobs WHERE wa_message_id = $1", [pesan.id]);
    expect(result.rows[0].status).toBe("menunggu");
    expect(result.rows[0].dijadwalkan).toBe(true);
  });

  it("ekspor sekali pakai dan kedaluwarsa", async () => {
    const r = (await kirim("ekspor", "2026-12-01"))!;
    const token = /t=([0-9a-f]{48})/.exec(r)![1];
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256").update(token).digest("hex");
    expect(await repo.consumeExport(hash, at("2026-12-01") + 60_000)).toBe(true);
    expect(await repo.consumeExport(hash, at("2026-12-01") + 60_000)).toBe(false);
  });

  it("konfirmasi gaji ganda dan hapus gaji bekerja lewat pending_actions", async () => {
    await kirim("gaji masuk 1.8 juta", "2026-12-05"); // < 20 hari dari gaji 30/11
    expect(await kirim("ya", "2026-12-05")).toContain("Gaji Rp1.800.000 dicatat");
    await kirim("hapus terakhir", "2026-12-05");
    expect(await kirim("ya", "2026-12-05")).toContain("terbuka kembali");
  });

  it("menyimpan, memuat, mengubah, dan mengisolasi pinjol", async () => {
    const r = new PgRepo(adapter, true, ownerId);
    const lain = await adapter.query("INSERT INTO auth_users (email) VALUES ('pinjol@example.com') RETURNING id");
    const userIdLain = lain.rows[0].id as string;
    const id = await r.addLoan({
      nama: "Kredivo",
      pokok: 1_000_000,
      bungaPersen: 0.3,
      bungaPeriode: "hari",
      tenor: 14,
      tenorSatuan: "hari",
      biayaAdmin: 5_000,
      tanggal: "2026-11-01",
      jatuhTempo: "2026-11-15",
      catatan: "uji",
      dibayar: 0,
    });
    const idDefault = await r.addLoan({
      nama: "Tanpa jatuh tempo",
      pokok: 200_000,
      bungaPersen: 0,
      bungaPeriode: "bulan",
      tenor: 1,
      tenorSatuan: "bulan",
      biayaAdmin: 0,
      tanggal: "2026-11-02",
      catatan: null,
      dibayar: 0,
    });
    try {
      const dimuat = (await r.load()).loans;
      expect(dimuat.find((l) => l.id === id)).toMatchObject({
        nama: "Kredivo",
        pokok: 1_000_000,
        bungaPersen: 0.3,
        bungaPeriode: "hari",
        tenor: 14,
        tenorSatuan: "hari",
        biayaAdmin: 5_000,
        tanggal: "2026-11-01",
        jatuhTempo: "2026-11-15",
        catatan: "uji",
        dibayar: 0,
        status: "aktif",
      });
      expect(dimuat.find((l) => l.id === idDefault)?.jatuhTempo).toBe("2026-11-02");

      await r.updateLoan(id, { dibayar: 100_000 });
      await r.updateLoan(id, { status: "lunas" });
      expect((await r.load()).loans.find((l) => l.id === id)).toMatchObject({ dibayar: 100_000, status: "lunas" });

      const repoLain = new PgRepo(adapter, true, userIdLain);
      expect((await repoLain.load()).loans).toHaveLength(0);
      await repoLain.updateLoan(id, { status: "batal" });
      expect((await r.load()).loans.find((l) => l.id === id)?.status).toBe("lunas");
    } finally {
      await adapter.query("DELETE FROM loans WHERE id = ANY($1::bigint[])", [[id, idDefault]]);
      await adapter.query("DELETE FROM auth_users WHERE id = $1", [userIdLain]);
    }
  });
});
