import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { bangunDashboard } from "../src/lib/dashboard";
import { planAktifAtauKosong } from "../src/lib/engine";
import { PgRepo } from "../src/lib/pg-repo";
import { simpanRencana, tambahPos, tambahTransaksi } from "../src/lib/web-actions";

const HARI = "2026-01-15";
let db: PGlite;
let adapter: { query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };
let userId: string;

beforeAll(async () => {
  db = new PGlite({ parsers: { 20: (v: string) => Number(v), 1082: (v: string) => v } });
  adapter = {
    query: async (text: string, params?: unknown[]) => {
      const r = await db.query(text, params as any[]);
      return { rows: r.rows as any[], rowCount: r.affectedRows ? r.affectedRows : r.rows.length };
    },
  };
  await db.exec(readFileSync(path.join(process.cwd(), "db", "schema.sql"), "utf8"));
  const user = await adapter.query("INSERT INTO auth_users (email) VALUES ('kosong@example.com') RETURNING id");
  userId = user.rows[0].id;
});

describe("akun tanpa rencana aktif", () => {
  it("tetap bisa mencatat gaji manual dari web", async () => {
    const repo = new PgRepo(adapter, true, userId);
    const hasil = await tambahTransaksi(repo, HARI, {
      tipe: "gaji",
      nominal: 5_000_000,
      tanggal: HARI,
    });
    expect(hasil.id).toBeGreaterThan(0);

    const state = await repo.load();
    const gaji = state.txs.find((t) => t.id === hasil.id)!;
    expect(gaji.tipe).toBe("gaji");
    expect(gaji.planVersionId).toBeNull();
    expect(state.txs.some((t) => t.tipe === "selisih_gaji" && t.nominal === 5_000_000 && t.indukId === hasil.id)).toBe(true);
    expect(planAktifAtauKosong(state).items).toEqual([]);

    const d = bangunDashboard(state, HARI);
    expect(d.periode.aktif).toBe(true);
    expect(d.transaksi).toHaveLength(1);
  });

  it("bisa membuat rencana pertama dan pos pertama tanpa rencana aktif", async () => {
    const repo = new PgRepo(adapter, true, userId);
    const rencana = await simpanRencana(repo, HARI, [{ tipe: "dd", subPostId: null, nominal: 100_000 }], true);
    expect(rencana.versi).toBeGreaterThan(0);

    let state = await repo.load();
    expect(planAktifAtauKosong(state).items).toEqual([{ tipe: "dd", subPostId: null, nominal: 100_000 }]);
    expect(state.txs.some((t) => t.tipe === "selisih_gaji" && t.nominal === 100_000 && t.wadahAsal === "saldo")).toBe(true);

    const grup = await adapter.query("INSERT INTO groups (user_id, nama, urutan) VALUES ($1, 'Harian', 1) RETURNING id", [userId]);
    const pos = await tambahPos(repo, { groupId: Number(grup.rows[0].id), nama: "Makan", jatah: 50_000 });
    expect(pos.id).toBeGreaterThan(0);
    state = await repo.load();
    expect(planAktifAtauKosong(state).items.some((i) => i.tipe === "sub_pos" && i.subPostId === pos.id && i.nominal === 50_000)).toBe(true);
  });
});
