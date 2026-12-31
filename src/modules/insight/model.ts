import { jalankanAksiAi, susunKonteksAksi, USULAN_MS, validasiUsulanAi, type AksiAi } from "@/lib/ai-actions";
import { catatAudit } from "@/lib/audit";
import { bangunDashboard } from "@/lib/dashboard";
import { buatInsightClient, susunKonteksInsight, susunKonteksRiwayat, validasiPertanyaan } from "@/lib/insight";
import { bangunLaporan, periodeLaporanTerakhir, teksLaporan } from "@/lib/laporan";
import { wibDate } from "@/lib/parse/date";
import { getPool, PgRepo } from "@/lib/pg-repo";
import type { Pending } from "@/lib/types";
import { AksiError } from "@/lib/web-actions";

export interface UsulanAiView {
  id: number;
  ringkasan: string;
  aksi: AksiAi;
  pertanyaan: string;
  kedaluwarsaPada: number;
}

export interface HasilInsight {
  jawaban: string;
  pertanyaan: string;
  usulan?: UsulanAiView;
}

export interface OpsiInsight {
  /** Izinkan AI menyusun usulan aksi keuangan (default true). */
  izinkanAksi?: boolean;
}

function tampilkanUsulan(p: Pending): UsulanAiView {
  return {
    id: p.id,
    ringkasan: String(p.payload.ringkasan ?? ""),
    aksi: p.payload.aksi as AksiAi,
    pertanyaan: String(p.payload.pertanyaan ?? ""),
    kedaluwarsaPada: p.kedaluwarsaPada,
  };
}

export async function tanyaInsight(
  input: unknown,
  userId: string,
  opsi: OpsiInsight = {},
): Promise<HasilInsight> {
  const v = validasiPertanyaan(input);
  if (!v.ok) throw new AksiError(v.error);

  const client = buatInsightClient();
  if (!client) {
    throw new AksiError("Asisten AI belum aktif. Isi API key provider AI (mis. GROQ_API_KEY, OPENROUTER_API_KEY, GEMINI_API_KEY).");
  }

  const repo = new PgRepo(undefined, undefined, userId);
  const state = await repo.load();
  const data = bangunDashboard(state, wibDate(Date.now()));
  const konteks = `${susunKonteksInsight(data)}\n\n${susunKonteksRiwayat(state, data)}`;

  let jawaban: string | null = null;
  let aksiMentah: unknown[] = [];
  if (opsi.izinkanAksi !== false && client.usul) {
    const hasil = await client.usul(v.teks, `${konteks}\n\n${susunKonteksAksi(state)}`);
    if (hasil) {
      jawaban = hasil.jawaban;
      aksiMentah = hasil.aksi;
    }
  }
  if (!jawaban) jawaban = await client.tanya(v.teks, konteks);
  if (!jawaban) {
    throw new AksiError("Asisten sedang tidak bisa menjawab. Coba lagi sebentar lagi.");
  }
  if (!aksiMentah.length) return { jawaban, pertanyaan: v.teks };

  const nowMs = Date.now();
  try {
    const tersimpan = await repo.transaction(async (tx) => {
      const terbaru = await tx.load();
      const usulan = validasiUsulanAi(terbaru, aksiMentah, wibDate(nowMs));
      const id = await tx.addPending(
        "ai_action",
        { aksi: usulan.aksi, ringkasan: usulan.ringkasan, pertanyaan: v.teks },
        nowMs + USULAN_MS,
      );
      return {
        id,
        ringkasan: usulan.ringkasan,
        aksi: usulan.aksi,
        pertanyaan: v.teks,
        kedaluwarsaPada: nowMs + USULAN_MS,
      } satisfies UsulanAiView;
    });
    return { jawaban, pertanyaan: v.teks, usulan: tersimpan };
  } catch (e) {
    if (e instanceof AksiError) {
      return {
        jawaban: `${jawaban}\n\nUsulan aksi ditolak sistem: ${e.message}`,
        pertanyaan: v.teks,
      };
    }
    throw e;
  }
}

export async function daftarUsulanAi(userId: string, nowMs = Date.now()): Promise<UsulanAiView[]> {
  const repo = new PgRepo(undefined, undefined, userId);
  const rows = await repo.listPending(["ai_action"]);
  const hidup: Pending[] = [];
  for (const p of rows) {
    if (p.kedaluwarsaPada <= nowMs) await repo.resolvePending(p.id, "kedaluwarsa");
    else hidup.push(p);
  }
  return hidup.map(tampilkanUsulan);
}

export async function putuskanUsulanAi(
  input: { id?: unknown; keputusan?: unknown },
  userId: string,
  nowMs = Date.now(),
): Promise<{ pesan: string }> {
  const id = Number(input.id);
  if (!Number.isInteger(id) || id <= 0) throw new AksiError("Usulan tidak valid.");
  const keputusan = input.keputusan;
  if (keputusan !== "setuju" && keputusan !== "tolak") {
    throw new AksiError("Keputusan harus setuju atau tolak.");
  }
  const repo = new PgRepo(undefined, undefined, userId);
  const hasil = await repo.transaction(async (tx) => {
    const p = await tx.getPendingById(id);
    if (!p || p.jenis !== "ai_action") throw new AksiError("Usulan tidak ditemukan atau sudah diproses.");
    if (p.kedaluwarsaPada <= nowMs) {
      await tx.resolvePending(p.id, "kedaluwarsa");
      return { pesan: "Usulan sudah kedaluwarsa. Minta asisten membuat usulan baru." };
    }
    if (keputusan === "tolak") {
      await tx.resolvePending(p.id, "batal");
      return { pesan: "Usulan ditolak. Data tidak berubah." };
    }
    const aksi = p.payload.aksi as AksiAi | undefined;
    if (!aksi || typeof aksi !== "object") {
      await tx.resolvePending(p.id, "batal");
      throw new AksiError("Usulan aksi tidak valid.");
    }
    try {
      const eksekusi = await jalankanAksiAi(tx, wibDate(nowMs), aksi);
      await tx.resolvePending(p.id, "selesai");
      const ringkasan = String(p.payload.ringkasan ?? "");
      return { pesan: `Aksi AI disetujui dan dijalankan: ${ringkasan}${eksekusi ? ` (${eksekusi})` : ""}` };
    } catch (e) {
      if (e instanceof AksiError) {
        await tx.resolvePending(p.id, "batal");
        return { pesan: `Aksi gagal dijalankan: ${e.message} Usulan dibatalkan.` };
      }
      throw e;
    }
  });
  if (keputusan === "setuju" && hasil.pesan.startsWith("Aksi AI disetujui")) {
    await catatAudit("ai", "aksi_ai_dijalankan", { id });
  }
  return hasil;
}

async function nomorPemilik(): Promise<string | null> {
  try {
    const hasil = await getPool().query("SELECT wa_number FROM allowed_numbers WHERE aktif ORDER BY id LIMIT 1");
    return hasil.rows[0]?.wa_number ?? null;
  } catch (error) {
    if ((error as { code?: string }).code === "42P01") return null;
    throw error;
  }
}

/** Review bulanan otomatis, opt-in, dikirim ke outbox WhatsApp pemilik. */
export async function prosesReviewBulanan(hariIni = wibDate(Date.now())): Promise<{ terkirim: number; dilewati: number; gagal: number }> {
  const client = buatInsightClient();
  if (!client) return { terkirim: 0, dilewati: 0, gagal: 0 };
  const nomor = await nomorPemilik();
  if (!nomor) return { terkirim: 0, dilewati: 0, gagal: 0 };

  const users = await getPool().query("SELECT id FROM auth_users ORDER BY created_at, id");
  let terkirim = 0;
  let dilewati = 0;
  let gagal = 0;

  for (const user of users.rows as { id: string }[]) {
    try {
      const state = await new PgRepo(undefined, undefined, user.id).load();
      if (!state.config.aiReviewAktif) {
        dilewati += 1;
        continue;
      }
      const periode = periodeLaporanTerakhir("bulanan", hariIni);
      if (state.config.aiReviewTerakhir === periode.kunci) {
        dilewati += 1;
        continue;
      }

      const data = bangunDashboard(state, hariIni);
      const laporan = bangunLaporan(state, periode.dari, periode.sampai);
      const konteks = [
        susunKonteksInsight(data),
        susunKonteksRiwayat(state, data),
        `Laporan bulan ${periode.kunci}:\n${teksLaporan(laporan)}`,
      ].join("\n\n");
      const jawaban = await client.tanya(
        `Buat review keuangan bulan ${periode.kunci}: soroti pola, anomali, dan 3 langkah praktis.`,
        konteks,
      );
      if (!jawaban) {
        gagal += 1;
        continue;
      }

      const dikirim = await new PgRepo(undefined, undefined, user.id).transaction(async (tx) => {
        const terbaru = await tx.load();
        if (!terbaru.config.aiReviewAktif || terbaru.config.aiReviewTerakhir === periode.kunci) return false;
        await tx.addOutbox(nomor, `Review bulanan ${periode.kunci}\n\n${jawaban}`);
        await tx.setConfig("ai_review_terakhir", periode.kunci);
        return true;
      });
      if (dikirim) terkirim += 1;
      else dilewati += 1;
    } catch (error) {
      gagal += 1;
      console.error(`Review bulanan gagal (user ${user.id}): ${error instanceof Error ? error.message : "unknown"}`);
    }
  }

  return { terkirim, dilewati, gagal };
}
