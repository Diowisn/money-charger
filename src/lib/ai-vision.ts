/**
 * AI cadangan untuk membaca foto struk belanja / tangkapan layar transaksi (Groq vision).
 * Mirip ai.ts, tetapi sumbernya gambar, bukan teks, sehingga validasi "amount_text harus
 * muncul persis di pesan" tidak berlaku. Nominal tetap dihitung oleh parseAmount, bukan AI.
 */
import { adaProviderAi, panggilAi, parseJsonAi } from "./ai-provider";
import { parseAmount } from "./parse/amount";
import { extractDate } from "./parse/date";
import { catatPemakaian } from "./usage";

export interface StrukRaw {
  intent?: unknown;
  amount_text?: unknown;
  sub_pos?: unknown;
  tanggal_text?: unknown;
  label?: unknown;
  toko?: unknown;
  alamat?: unknown;
  kontak?: unknown;
  konsumen?: unknown;
  kasir?: unknown;
  kategori?: unknown;
  pajak_text?: unknown;
  dibayar_text?: unknown;
  kembalian_text?: unknown;
}

export interface StrukValid {
  nominal: number;
  /** nama sub-pos persis dari daftar, atau null (belum dipetakan) */
  subPos: string | null;
  tanggal: string | null;
  label: string | null;
  toko: string | null;
  alamat: string | null;
  kontak: string | null;
  konsumen: string | null;
  kasir: string | null;
  kategori: string | null;
  pajak: number | null;
  dibayar: number | null;
  kembalian: number | null;
}

function teksOpsional(nilai: unknown, maks = 120): string | null {
  return typeof nilai === "string" && nilai.trim() ? nilai.trim().slice(0, maks) : null;
}

function nominalOpsional(nilai: unknown): number | null {
  if (typeof nilai !== "string" || !nilai.trim()) return null;
  const a = parseAmount(normalisasiNominalStruk(nilai), { izinkanNol: true });
  return a.ok ? a.value : null;
}

/**
 * Struk Indonesia sering menulis ribuan dengan koma ("6,700") atau titik + desimal
 * ("1.175.000,00"). parseAmount sengaja ketat untuk teks chat, jadi format struk
 * dinormalkan lebih dulu: buang Rp/spasi, lalu hilangkan pemisah ribuan/desimal.
 */
export function normalisasiNominalStruk(teks: string): string {
  const tanpaRp = teks
    .trim()
    .replace(/^rp\.?\s*/i, "")
    .replace(/^(?:\(|\[)+/, "")
    .replace(/[)\]]+$/, "")
    .trim();
  const cocok = /(\d[\d.,]*)\s*$/.exec(tanpaRp);
  const angka = (cocok?.[1] ?? tanpaRp).replace(/\s+/g, "");
  if (!/^\d[\d.,]*$/.test(angka)) return teks;
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(angka)) return angka.replace(/\./g, "").replace(/,\d{1,2}$/, "");
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(angka)) return angka.replace(/,/g, "").replace(/\.\d{1,2}$/, "");
  if (/^\d+,\d{1,2}$/.test(angka)) return angka.replace(/,\d{1,2}$/, "");
  return angka;
}

export type StrukVerdict =
  | { ok: true; hasil: StrukValid }
  | { ok: false; alasan: "tidak_jelas" | "gagal"; detail?: string };

/** Fungsi murni supaya bisa diuji tanpa jaringan/gambar sungguhan. */
export function validasiStruk(raw: StrukRaw | null, namaSubPos: string[], today: string): StrukVerdict {
  if (!raw || typeof raw !== "object") return { ok: false, alasan: "gagal", detail: "bukan objek" };
  if (raw.intent === "tidak_jelas") return { ok: false, alasan: "tidak_jelas" };
  if (raw.intent !== "out") return { ok: false, alasan: "gagal", detail: "intent" };

  const amountText = typeof raw.amount_text === "string" ? raw.amount_text.trim() : "";
  if (!amountText) return { ok: false, alasan: "tidak_jelas", detail: "amount_text kosong" };
  const a = parseAmount(normalisasiNominalStruk(amountText));
  if (!a.ok) return { ok: false, alasan: "tidak_jelas", detail: a.reason };

  let subPos: string | null = null;
  if (typeof raw.sub_pos === "string") subPos = namaSubPos.find((n) => n === raw.sub_pos) ?? null;

  let tanggal: string | null = null;
  if (typeof raw.tanggal_text === "string" && raw.tanggal_text.trim()) {
    const d = extractDate(raw.tanggal_text.trim(), today);
    if (!d.error && d.date) tanggal = d.date; // gagal parse tanggal -> abaikan, pakai tanggal hari ini
  }

  const toko = teksOpsional(raw.toko);
  const label = toko ?? teksOpsional(raw.label, 80);
  return {
    ok: true,
    hasil: {
      nominal: a.value,
      subPos,
      tanggal,
      label,
      toko,
      alamat: teksOpsional(raw.alamat),
      kontak: teksOpsional(raw.kontak, 40),
      konsumen: teksOpsional(raw.konsumen),
      kasir: teksOpsional(raw.kasir, 60),
      kategori: teksOpsional(raw.kategori, 60),
      pajak: nominalOpsional(raw.pajak_text),
      dibayar: nominalOpsional(raw.dibayar_text),
      kembalian: nominalOpsional(raw.kembalian_text),
    },
  };
}

export interface VisionClient {
  /** Mengembalikan objek JSON mentah, atau null bila gagal/timeout/kuota habis. */
  parseReceipt(imageBase64: string, mimeType: string, namaSubPos: string[], caption?: string): Promise<StrukRaw | null>;
}

const SISTEM_STRUK = `Kamu membaca foto struk belanja atau tangkapan layar transaksi (bank/e-wallet) berbahasa Indonesia.
Balas HANYA dengan satu objek JSON berisi kunci:
- "intent": "out" bila ini jelas pengeluaran/pembayaran, atau "tidak_jelas" bila gambar tidak bisa dibaca atau bukan struk/transaksi
- "amount_text": nominal TOTAL akhir yang dibayar PERSIS seperti tertulis di gambar, termasuk pajak/biaya admin/biaya transfer bila ada. Bila ada baris "Total", pakai angka itu. Jangan dihitung ulang.
- "sub_pos": pilih satu nama dari daftar yang diberikan PERSIS berdasarkan barang yang dibeli, bukan sekadar nama toko. Cocokkan makna barang dengan nama pos. Contoh: makanan, minuman, camilan -> pos Jajan bila tersedia; ongkos -> Transportasi; obat -> Kesehatan. Untuk struk campuran pilih pos yang paling sesuai dengan barang utama/nilai belanja terbesar. Jangan buat nama pos baru. Pilih tebakan paling masuk akal, null hanya bila barang dan merchant sama-sama tidak memberi petunjuk.
- "tanggal_text": tanggal transaksi persis seperti tertulis di gambar (mis. "20/10/2026"), atau null bila tidak terlihat; jangan menebak tanggal
- "toko": nama toko/merchant; gunakan nama yang terlihat atau logo yang dapat dikenali, null bila tidak dapat dikenali
- "alamat": alamat toko persis bila terlihat, selain itu null
- "kontak": nomor telepon toko persis bila terlihat, selain itu null
- "konsumen": nama konsumen/pelanggan persis bila terlihat, selain itu null
- "kasir": nama kasir persis bila terlihat, selain itu null
- "kategori": ringkasan kategori barang yang dibeli berdasarkan nama barang bila kategori tidak tertulis, atau null bila barang tidak dapat dikenali
- "pajak_text": nominal pajak/PPN persis seperti tertulis, atau null
- "dibayar_text": nominal uang dibayar persis seperti tertulis, atau null
- "kembalian_text": nominal kembalian persis seperti tertulis, atau null
- "label": keterangan singkat bila "toko" tidak ada, atau null
Jika nominal total tidak terlihat jelas, intent harus "tidak_jelas".`;

export function buatVisionClient(env: NodeJS.ProcessEnv = process.env): VisionClient | null {
  if (!adaProviderAi(env, "vision")) return null;
  return {
    async parseReceipt(imageBase64, mimeType, namaSubPos, caption) {
      void catatPemakaian("ai_vision");
      const teksUser = `Daftar sub_pos: ${JSON.stringify(namaSubPos)}${caption ? `\nCatatan dari pengguna: ${JSON.stringify(caption)}` : ""}`;
      const hasil = await panggilAi(
        {
          task: "vision",
          json: true,
          temperature: 0,
          maxTokens: 1200,
          timeoutMs: 25_000,
          messages: [
            { role: "system", content: SISTEM_STRUK },
            {
              role: "user",
              content: [
                { type: "text", text: teksUser },
                { type: "image", mimeType, base64: imageBase64 },
              ],
            },
          ],
        },
        env,
      );
      if (!hasil) return null;
      const data = parseJsonAi(hasil.text);
      return data && typeof data === "object" && !Array.isArray(data) ? (data as StrukRaw) : null;
    },
  };
}

/** Alias lama; kini memakai semua provider vision yang dikonfigurasi. */
export function buatGroqVisionClient(env: NodeJS.ProcessEnv = process.env): VisionClient | null {
  return buatVisionClient(env);
}
