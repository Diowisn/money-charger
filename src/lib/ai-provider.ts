/**
 * Lapisan adapter multi-provider AI.
 *
 * Semua fitur AI (parsing pesan bebas, baca struk, tanya-jawab, usulan aksi)
 * memakai satu pintu ini. Provider yang didukung:
 * Groq, OpenRouter, OpenAI, Anthropic, Google Gemini, DeepSeek, Mistral, xAI,
 * dan Ollama lokal.
 *
 * Urutan provider diatur lewat env (dipisah koma), misalnya:
 *   AI_PROVIDERS=groq,openrouter,gemini
 *   AI_VISION_PROVIDERS=gemini,openrouter,groq
 *   AI_INSIGHT_PROVIDERS=openrouter,anthropic
 *   AI_AKSI_PROVIDERS=anthropic,openrouter
 * Per tugas juga bisa memilih model per provider lewat env, mis. OPENAI_MODEL,
 * GEMINI_MODEL, OPENROUTER_INSIGHT_MODEL, GROQ_VISION_MODEL.
 *
 * Bila provider utama kena rate limit / 5xx / timeout / model tidak ada, sistem
 * mencoba provider berikutnya (maks. AI_MAX_PROVIDERS, default 3).
 */
export type TaskAi = "parse" | "vision" | "insight" | "aksi";

export type ProviderId =
  | "groq"
  | "openrouter"
  | "openai"
  | "anthropic"
  | "gemini"
  | "deepseek"
  | "mistral"
  | "xai"
  | "ollama";

export type BagianPesan =
  | { type: "text"; text: string }
  | { type: "image"; mimeType: string; base64: string };

export interface PesanAi {
  role: "system" | "user" | "assistant";
  content: string | BagianPesan[];
}

export interface PermintaanAi {
  task: TaskAi;
  messages: PesanAi[];
  /** Minta balasan berupa objek JSON (bila provider mendukung). */
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  /** Aktifkan reasoning rendah untuk model gpt-oss (hemat token & cepat). */
  reasoningLow?: boolean;
  timeoutMs?: number;
}

export interface HasilAi {
  text: string;
  provider: ProviderId;
  model: string;
}

interface DefinisiProvider {
  prefix: string;
  baseUrl: string;
  keyEnv: string[];
  defaultModel: string;
  defaultVisionModel?: string;
  format: "openai" | "anthropic" | "gemini";
  /** Apakah provider punya model vision bawaan. */
  vision: boolean;
  /** Boleh dipakai tanpa API key (Ollama lokal). */
  keyless?: boolean;
  /** Khusus Ollama: hanya aktif bila env ini diisi. */
  activationEnv?: string[];
}

const DEFINISI: Record<ProviderId, DefinisiProvider> = {
  groq: {
    prefix: "GROQ",
    baseUrl: "https://api.groq.com/openai/v1",
    keyEnv: ["GROQ_API_KEY"],
    defaultModel: "openai/gpt-oss-20b",
    defaultVisionModel: "qwen/qwen3.8-27b",
    format: "openai",
    vision: true,
  },
  openrouter: {
    prefix: "OPENROUTER",
    baseUrl: "https://openrouter.ai/api/v1",
    keyEnv: ["OPENROUTER_API_KEY"],
    defaultModel: "openrouter/free",
    format: "openai",
    vision: true,
  },
  openai: {
    prefix: "OPENAI",
    baseUrl: "https://api.openai.com/v1",
    keyEnv: ["OPENAI_API_KEY"],
    defaultModel: "gpt-4o-mini",
    format: "openai",
    vision: true,
  },
  anthropic: {
    prefix: "ANTHROPIC",
    baseUrl: "https://api.anthropic.com/v1",
    keyEnv: ["ANTHROPIC_API_KEY"],
    defaultModel: "claude-haiku-4-5",
    format: "anthropic",
    vision: true,
  },
  gemini: {
    prefix: "GEMINI",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    keyEnv: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    defaultModel: "gemini-3.5-flash-lite",
    format: "gemini",
    vision: true,
  },
  deepseek: {
    prefix: "DEEPSEEK",
    baseUrl: "https://api.deepseek.com/v1",
    keyEnv: ["DEEPSEEK_API_KEY"],
    defaultModel: "deepseek-chat",
    format: "openai",
    vision: false,
  },
  mistral: {
    prefix: "MISTRAL",
    baseUrl: "https://api.mistral.ai/v1",
    keyEnv: ["MISTRAL_API_KEY"],
    defaultModel: "mistral-small-latest",
    defaultVisionModel: "mistral-small-latest",
    format: "openai",
    vision: true,
  },
  xai: {
    prefix: "XAI",
    baseUrl: "https://api.x.ai/v1",
    keyEnv: ["XAI_API_KEY"],
    defaultModel: "grok-2-latest",
    defaultVisionModel: "grok-2-vision-latest",
    format: "openai",
    vision: true,
  },
  ollama: {
    prefix: "OLLAMA",
    baseUrl: "http://localhost:11434/v1",
    // Ollama lokal tanpa key; Ollama Cloud memakai OLLAMA_API_KEY + base URL cloud.
    keyEnv: ["OLLAMA_API_KEY"],
    defaultModel: "llama3.1",
    format: "openai",
    vision: false,
    keyless: true,
    activationEnv: ["OLLAMA_API_KEY", "OLLAMA_BASE_URL", "OLLAMA_MODEL", "OLLAMA_VISION_MODEL"],
  },
};

const URUTAN_BAWAAN: ProviderId[] = [
  "groq",
  "openrouter",
  "openai",
  "gemini",
  "anthropic",
  "deepseek",
  "mistral",
  "xai",
  "ollama",
];

function envTerisi(env: NodeJS.ProcessEnv, nama: string): string | undefined {
  const nilai = env[nama]?.trim();
  return nilai || undefined;
}

function kunciProvider(def: DefinisiProvider, env: NodeJS.ProcessEnv): string | undefined {
  for (const nama of def.keyEnv) {
    const nilai = envTerisi(env, nama);
    if (nilai) return nilai;
  }
  return def.keyless ? "" : undefined;
}

function baseUrlProvider(id: ProviderId, env: NodeJS.ProcessEnv): string {
  const def = DEFINISI[id];
  const khusus = envTerisi(env, `${def.prefix}_BASE_URL`);
  let url = khusus ?? def.baseUrl;
  if (id === "ollama") {
    url = khusus ?? envTerisi(env, "OLLAMA_BASE_URL") ?? (envTerisi(env, "OLLAMA_API_KEY") ? "https://ollama.com/v1" : def.baseUrl);
  }
  return url.replace(/\/+$/, "");
}

function providerAktif(id: ProviderId, env: NodeJS.ProcessEnv): boolean {
  const def = DEFINISI[id];
  const kunci = kunciProvider(def, env);
  if (kunci === undefined) return false;
  if (def.activationEnv && !def.activationEnv.some((nama) => Boolean(envTerisi(env, nama)))) return false;
  return true;
}

function providerMendukungTask(id: ProviderId, task: TaskAi, env: NodeJS.ProcessEnv): boolean {
  const def = DEFINISI[id];
  if (task !== "vision") return true;
  if (def.vision) return true;
  // Provider non-vision tetap bisa dipakai bila pengguna mengisi model vision eksplisit.
  return Boolean(envTerisi(env, `${def.prefix}_VISION_MODEL`));
}

function namaEnvProvider(task: TaskAi): string[] {
  if (task === "aksi") return ["AI_AKSI_PROVIDERS", "AI_ACTION_PROVIDERS"];
  return [`AI_${task.toUpperCase()}_PROVIDERS`];
}

function bacaDaftar(env: NodeJS.ProcessEnv, nama: string): ProviderId[] {
  return (env[nama] ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is ProviderId => s in DEFINISI);
}

/** Daftar provider yang siap dipakai untuk task tertentu, sesuai urutan env. */
export function daftarProviderAi(env: NodeJS.ProcessEnv = process.env, task: TaskAi = "parse"): ProviderId[] {
  let urutan: ProviderId[] = [];
  for (const nama of namaEnvProvider(task)) {
    urutan = bacaDaftar(env, nama);
    if (urutan.length) break;
  }
  if (!urutan.length) urutan = bacaDaftar(env, "AI_PROVIDERS");
  if (!urutan.length) urutan = URUTAN_BAWAAN;
  return [...new Set(urutan)].filter((id) => providerAktif(id, env) && providerMendukungTask(id, task, env));
}

export function adaProviderAi(env: NodeJS.ProcessEnv = process.env, task: TaskAi = "parse"): boolean {
  return daftarProviderAi(env, task).length > 0;
}

function modelProvider(def: DefinisiProvider, task: TaskAi, env: NodeJS.ProcessEnv): string {
  const dasar = envTerisi(env, `${def.prefix}_MODEL`) ?? def.defaultModel;
  if (task === "vision") return envTerisi(env, `${def.prefix}_VISION_MODEL`) ?? def.defaultVisionModel ?? dasar;
  if (task === "insight" || task === "aksi") return envTerisi(env, `${def.prefix}_INSIGHT_MODEL`) ?? dasar;
  return dasar;
}

function modelCadangan(def: DefinisiProvider, env: NodeJS.ProcessEnv): string[] {
  return (env[`${def.prefix}_FALLBACK_MODELS`] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

type StatusPanggilan =
  | { ok: true; text: string }
  | { ok: false; jenis: "rate_limit" | "model" | "retry" | "fatal" };

function klasifikasiStatus(status: number): "rate_limit" | "model" | "retry" | "fatal" {
  if (status === 404) return "model";
  if (status === 429) return "rate_limit";
  if (status >= 500) return "retry";
  return "fatal";
}

function pesanOpenAi(messages: PesanAi[]): unknown[] {
  return messages.map((m) => ({
    role: m.role,
    content:
      typeof m.content === "string"
        ? m.content
        : m.content.map((b) =>
            b.type === "text"
              ? { type: "text", text: b.text }
              : { type: "image_url", image_url: { url: `data:${b.mimeType};base64,${b.base64}` } },
          ),
  }));
}

function pesanAnthropic(messages: PesanAi[]): unknown[] {
  return messages.map((m) => ({
    role: m.role === "assistant" ? "assistant" : "user",
    content:
      typeof m.content === "string"
        ? m.content
        : m.content.map((b) =>
            b.type === "text"
              ? { type: "text", text: b.text }
              : { type: "image", source: { type: "base64", media_type: b.mimeType, data: b.base64 } },
          ),
  }));
}

function pesanGemini(messages: PesanAi[]): unknown[] {
  return messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts:
      typeof m.content === "string"
        ? [{ text: m.content }]
        : m.content.map((b) =>
            b.type === "text"
              ? { text: b.text }
              : { inlineData: { mimeType: b.mimeType, data: b.base64 } },
          ),
  }));
}

async function bacaRespons(res: Response): Promise<StatusPanggilan> {
  if (!res.ok) return { ok: false, jenis: klasifikasiStatus(res.status) };
  try {
    return { ok: true, text: await res.text() };
  } catch {
    return { ok: false, jenis: "retry" };
  }
}

async function panggilSekali(
  id: ProviderId,
  model: string,
  apiKey: string | undefined,
  req: PermintaanAi,
  env: NodeJS.ProcessEnv,
): Promise<StatusPanggilan> {
  const def = DEFINISI[id];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), req.timeoutMs ?? 25_000);
  try {
    const baseUrl = baseUrlProvider(id, env);
    const temperature = req.temperature ?? 0.3;
    const maxTokens = req.maxTokens ?? 1024;
    const sistem = req.messages.filter((m) => m.role === "system");
    const percakapan = req.messages.filter((m) => m.role !== "system");
    let url: string;
    const headers: Record<string, string> = { "content-type": "application/json" };
    let body: Record<string, unknown>;

    if (def.format === "anthropic") {
      url = `${baseUrl}/messages`;
      if (apiKey) headers["x-api-key"] = apiKey;
      headers["anthropic-version"] = "2023-06-01";
      const teksSistem = sistem
        .map((m) => (typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : "")).join("\n")))
        .filter(Boolean)
        .join("\n\n");
      body = {
        model,
        max_tokens: maxTokens,
        temperature,
        ...(teksSistem ? { system: teksSistem } : {}),
        messages: pesanAnthropic(percakapan),
      };
    } else if (def.format === "gemini") {
      url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey ?? "")}`;
      const teksSistem = sistem
        .map((m) => (typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : "")).join("\n")))
        .filter(Boolean)
        .join("\n\n");
      body = {
        ...(teksSistem ? { systemInstruction: { parts: [{ text: teksSistem }] } } : {}),
        contents: pesanGemini(percakapan),
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
          ...(req.json ? { responseMimeType: "application/json" } : {}),
        },
      };
    } else {
      url = `${baseUrl}/chat/completions`;
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      if (id === "openrouter") {
        if (envTerisi(env, "APP_BASE_URL")) headers["HTTP-Referer"] = envTerisi(env, "APP_BASE_URL")!;
        headers["X-Title"] = "Money Charger";
      }
      body = {
        model,
        messages: pesanOpenAi(req.messages),
        temperature,
        max_tokens: maxTokens,
        ...(req.json ? { response_format: { type: "json_object" } } : {}),
      };
      if (req.reasoningLow && /gpt-oss/i.test(model)) body.reasoning_effort = "low";
    }

    const res = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers,
      body: JSON.stringify(body),
    });
    const dasar = await bacaRespons(res);
    if (!dasar.ok) return dasar;

    let data: unknown;
    try {
      data = JSON.parse(dasar.text);
    } catch {
      return { ok: false, jenis: "retry" };
    }

    if (def.format === "anthropic") {
      const isi = (data as { content?: { type?: string; text?: string }[] }).content
        ?.filter((c) => c.type === "text")
        .map((c) => c.text ?? "")
        .join("");
      return isi ? { ok: true, text: isi } : { ok: false, jenis: "fatal" };
    }
    if (def.format === "gemini") {
      const isi = (data as { candidates?: { content?: { parts?: { text?: string }[] } }[] }).candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("");
      return isi ? { ok: true, text: isi } : { ok: false, jenis: "fatal" };
    }
    const isi = (data as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content;
    return isi ? { ok: true, text: isi } : { ok: false, jenis: "fatal" };
  } catch {
    return { ok: false, jenis: "retry" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Panggil model AI dengan fallback berantai antar model (dalam satu provider)
 * dan antar provider. Mengembalikan null bila semua gagal.
 */
export async function panggilAi(
  req: PermintaanAi,
  env: NodeJS.ProcessEnv = process.env,
): Promise<HasilAi | null> {
  const daftar = daftarProviderAi(env, req.task);
  if (!daftar.length) return null;
  const batasEnv = Number.parseInt(env.AI_MAX_PROVIDERS ?? "", 10);
  const maksProvider = Number.isFinite(batasEnv) && batasEnv > 0 ? Math.min(batasEnv, 10) : 3;

  for (const id of daftar.slice(0, maksProvider)) {
    const def = DEFINISI[id];
    const apiKey = kunciProvider(def, env);
    const utama = modelProvider(def, req.task, env);
    const models = [...new Set([utama, ...modelCadangan(def, env)])];
    for (const model of models) {
      let r = await panggilSekali(id, model, apiKey, req, env);
      if (r.ok) return { text: r.text, provider: id, model };
      if (r.jenis === "model") continue;
      if (r.jenis === "retry") {
        r = await panggilSekali(id, model, apiKey, req, env);
        if (r.ok) return { text: r.text, provider: id, model };
        if (r.jenis === "model") continue;
      }
      // rate limit / fatal / retry habis: jangan coba model lain di provider yang sama
      break;
    }
  }
  return null;
}

/** Parse JSON yang mungkin dibungkus code fence atau kalimat pembuka. */
export function parseJsonAi(teks: string): unknown | null {
  const bersih = teks
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(bersih);
  } catch {
    const mulai = bersih.indexOf("{");
    const akhir = bersih.lastIndexOf("}");
    if (mulai >= 0 && akhir > mulai) {
      try {
        return JSON.parse(bersih.slice(mulai, akhir + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}
