/**
 * AI cadangan (Groq, SRS 7). AI hanya mengubah bahasa bebas jadi data terstruktur.
 * Nominal TIDAK dihitung AI: AI mengembalikan potongan teks, lalu parseAmount yang menghitung.
 */
import { adaProviderAi, panggilAi, parseJsonAi } from "./ai-provider";
import { parseAmount } from "./parse/amount";
import { extractDate } from "./parse/date";
import { catatPemakaian } from "./usage";

export type AiIntent = "out" | "in" | "bonus" | "gaji" | "tidak_jelas";

export interface AiRaw {
  intent?: unknown;
  amount_text?: unknown;
  sub_pos?: unknown;
  tanggal_text?: unknown;
  label?: unknown;
}

export interface AiValid {
  intent: "out" | "in" | "bonus";
  nominal: number;
  /** nama sub-pos persis dari daftar, atau null (belum dipetakan) */
  subPos: string | null;
  tanggal: string | null;
  label: string | null;
}

export type AiVerdict =
  | { ok: true; hasil: AiValid }
  | { ok: false; alasan: "gaji" | "gagal"; detail?: string };

/** Validasi SRS 7.3. Fungsi murni supaya AC-12/AC-13 bisa diuji tanpa jaringan. */
export function validasiAi(raw: AiRaw | null, pesan: string, namaSubPos: string[], today: string): AiVerdict {
  if (!raw || typeof raw !== "object") return { ok: false, alasan: "gagal", detail: "bukan objek" };
  const intent = raw.intent;
  if (intent === "gaji") return { ok: false, alasan: "gaji" }; // tidak boleh dieksekusi langsung (7.3 poin 4)
  if (intent !== "out" && intent !== "in" && intent !== "bonus") return { ok: false, alasan: "gagal", detail: "intent" };

  const amountText = typeof raw.amount_text === "string" ? raw.amount_text.trim() : "";
  if (!amountText || !pesan.toLowerCase().includes(amountText.toLowerCase())) {
    return { ok: false, alasan: "gagal", detail: "amount_text bukan bagian dari pesan" }; // 7.3 poin 1
  }
  const a = parseAmount(amountText);
  if (!a.ok) return { ok: false, alasan: "gagal", detail: a.reason };

  let subPos: string | null = null;
  if (typeof raw.sub_pos === "string") subPos = namaSubPos.find((n) => n === raw.sub_pos) ?? null; // 7.3 poin 3

  let tanggal: string | null = null;
  if (typeof raw.tanggal_text === "string" && raw.tanggal_text.trim()) {
    const t = raw.tanggal_text.trim();
    if (!pesan.toLowerCase().includes(t.toLowerCase())) return { ok: false, alasan: "gagal", detail: "tanggal_text" };
    const d = extractDate(t, today);
    if (d.error || !d.date) return { ok: false, alasan: "gagal", detail: "tanggal" };
    tanggal = d.date;
  }

  const label = typeof raw.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 80) : null;
  return { ok: true, hasil: { intent, nominal: a.value, subPos, tanggal, label } };
}

export interface AiClient {
  /** Mengembalikan objek JSON mentah, atau null bila gagal/timeout/kuota habis. */
  parse(pesan: string, namaSubPos: string[]): Promise<AiRaw | null>;
}

const SISTEM = `Kamu mengubah satu pesan catatan keuangan pribadi berbahasa Indonesia menjadi JSON.
Balas HANYA dengan satu objek JSON berisi kunci:
- "intent": "out", "in", "bonus", "gaji", atau "tidak_jelas"
  * "out" = pengeluaran/pembayaran, termasuk top up e-wallet, isi pulsa, dan bayar tagihan.
  * "in" = uang masuk selain gaji/bonus, termasuk transfer masuk, cashback, komisi, undian,
    bunga bank, penjualan barang, dan pembayaran utang orang ke kita.
  * "bonus" HANYA bila pesan menyebut kata "bonus" secara eksplisit.
  * "gaji" HANYA untuk gaji/upah/payroll dari pekerjaan.
  * "tidak_jelas" bila bukan transaksi keuangan atau nominal tidak ada.
- "amount_text": potongan teks nominal PERSIS seperti tertulis di pesan (jangan diubah, jangan dihitung)
- "sub_pos": salah satu nama dari daftar yang diberikan PERSIS, atau null bila tidak yakin
- "tanggal_text": potongan teks tanggal persis dari pesan bila ada tanggal yang didukung
  ("kemarin", "kemarin lusa", "tgl 20", "17/10"). Untuk kata seperti "tadi"/"barusan", isi null.
  Jangan mengarang tanggal.
- "label": uraian singkat, atau null
Contoh arah uang:
- "Andi bayar utang 200rb" = Andi mengembalikan utang ke kita -> intent "in".
- "bayar utang Andi 200rb" = kita membayar utang ke Andi -> intent "out".
- "top up e-wallet 100rb" -> intent "out".
- "bonus 200rb" -> intent "bonus".
Jangan menebak nominal. Jika nominal tidak ada di pesan, intent = "tidak_jelas".`;

/**
 * Membuat client parsing teks bebas dari provider AI mana pun yang aktif
 * (Groq, OpenRouter, OpenAI, Gemini, Anthropic, DeepSeek, Mistral, xAI, Ollama).
 */
export function buatAiClient(env: NodeJS.ProcessEnv = process.env): AiClient | null {
  if (!adaProviderAi(env, "parse")) return null;
  return {
    async parse(pesan, nama) {
      // Hanya teks pesan dan nama sub-pos yang dikirim; tidak ada nomor telepon (FR-74).
      void catatPemakaian("ai_parse");
      const hasil = await panggilAi(
        {
          task: "parse",
          json: true,
          temperature: 0,
          maxTokens: 512,
          timeoutMs: 20_000,
          messages: [
            { role: "system", content: SISTEM },
            { role: "user", content: `Daftar sub_pos: ${JSON.stringify(nama)}\nPesan: ${JSON.stringify(pesan)}` },
          ],
        },
        env,
      );
      if (!hasil) return null;
      const data = parseJsonAi(hasil.text);
      return data && typeof data === "object" && !Array.isArray(data) ? (data as AiRaw) : null;
    },
  };
}

/** Alias lama; kini memakai semua provider yang dikonfigurasi. */
export function buatGroqClient(env: NodeJS.ProcessEnv = process.env): AiClient | null {
  return buatAiClient(env);
}
