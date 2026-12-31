import { afterEach, describe, expect, it, vi } from "vitest";
import { buatAiClient } from "@/lib/ai";
import { daftarProviderAi, parseJsonAi, panggilAi } from "@/lib/ai-provider";
import { buatVisionClient } from "@/lib/ai-vision";
import { buatInsightClient } from "@/lib/insight";

afterEach(() => vi.unstubAllGlobals());

const jsonResponse = (content: unknown) =>
  new Response(JSON.stringify({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] }), { status: 200 });

describe("adapter multi-provider AI", () => {
  it("jatuh ke provider berikutnya setelah 429 dan mengirim header yang benar", async () => {
    const ambil = vi.fn()
      .mockResolvedValueOnce(new Response("{}", { status: 429 }))
      .mockResolvedValueOnce(jsonResponse({ intent: "out", amount_text: "25rb", sub_pos: null }));
    vi.stubGlobal("fetch", ambil);

    const client = buatAiClient({
      NODE_ENV: "test" as const,
      GROQ_API_KEY: "k-groq",
      OPENROUTER_API_KEY: "k-or",
      AI_PROVIDERS: "groq,openrouter",
    });
    const hasil = await client!.parse("kopi 25rb", ["Makan"]);

    expect(hasil?.intent).toBe("out");
    expect(ambil).toHaveBeenCalledTimes(2);
    expect(ambil.mock.calls[0][0]).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(ambil.mock.calls[1][0]).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect((ambil.mock.calls[1][1].headers as Record<string, string>).authorization).toBe("Bearer k-or");
    expect(JSON.parse(ambil.mock.calls[1][1].body).model).toBe("openrouter/free");
  });

  it("memakai urutan provider per tugas dari env", () => {
    const env = { NODE_ENV: "test" as const, GROQ_API_KEY: "a", GEMINI_API_KEY: "b", OPENAI_API_KEY: "c" };
    expect(daftarProviderAi(env, "parse")).toEqual(["groq", "openai", "gemini"]);
    expect(daftarProviderAi({ ...env, AI_PROVIDERS: "gemini,groq" }, "parse")).toEqual(["gemini", "groq"]);
    expect(daftarProviderAi({ ...env, AI_INSIGHT_PROVIDERS: "gemini,openai" }, "insight")).toEqual(["gemini", "openai"]);
    expect(daftarProviderAi({ ...env, AI_VISION_PROVIDERS: "openai" }, "vision")).toEqual(["openai"]);
    expect(daftarProviderAi({ ...env, AI_AKSI_PROVIDERS: "openai,gemini" }, "aksi")).toEqual(["openai", "gemini"]);
  });

  it("menolak provider non-vision untuk foto kecuali model vision diisi", () => {
    const env = { NODE_ENV: "test" as const, DEEPSEEK_API_KEY: "d" };
    expect(daftarProviderAi(env, "vision")).toEqual([]);
    expect(buatVisionClient(env)).toBeNull();
    expect(daftarProviderAi({ ...env, DEEPSEEK_VISION_MODEL: "deepseek-vision" }, "vision")).toEqual(["deepseek"]);
  });

  it("mengirim format Anthropic (x-api-key + system + gambar base64)", async () => {
    const ambil = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ intent: "out", amount_text: "15rb", toko: "Warung" }) }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", ambil);

    const client = buatVisionClient({ NODE_ENV: "test" as const, ANTHROPIC_API_KEY: "k-ant" });
    const hasil = await client!.parseReceipt("QUJD", "image/png", ["Makan"], "kopi");

    expect(hasil?.toko).toBe("Warung");
    const [url, init] = ambil.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("k-ant");
    expect((init.headers as Record<string, string>)["anthropic-version"]).toBe("2023-06-01");
    const body = JSON.parse(init.body);
    expect(body.model).toBe("claude-haiku-4-5");
    expect(body.system).toContain("struk");
    const konten = body.messages[0].content;
    expect(konten[1]).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD" } });
  });

  it("mengirim format Gemini (inlineData + responseMimeType) dan membaca jawabannya", async () => {
    const ambil = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ jawaban: "Saldo aman.", aksi: [] }) }] } }],
      }), { status: 200 }),
    );
    vi.stubGlobal("fetch", ambil);

    const client = buatInsightClient({ NODE_ENV: "test" as const, GEMINI_API_KEY: "k-gem" });
    const hasil = await client!.usul!("bagaimana saldo?", "Saldo Rp100.000");

    expect(hasil).toEqual({ jawaban: "Saldo aman.", aksi: [] });
    const [url, init] = ambil.mock.calls[0];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=k-gem");
    const body = JSON.parse(init.body);
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.systemInstruction.parts[0].text).toContain("asisten keuangan");
    expect(body.contents[0].parts[0].text).toContain("Saldo Rp100.000");
  });

  it("model vision Gemini mengirim gambar sebagai inlineData", async () => {
    const ambil = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ intent: "out", amount_text: "10rb" }) }] } }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", ambil);
    const client = buatVisionClient({ NODE_ENV: "test" as const, GEMINI_API_KEY: "k-gem" });

    const hasil = await client!.parseReceipt("QUJD", "image/jpeg", []);
    expect(hasil?.amount_text).toBe("10rb");
    const body = JSON.parse(ambil.mock.calls[0][1].body);
    const parts = body.contents[0].parts;
    expect(parts[1]).toEqual({ inlineData: { mimeType: "image/jpeg", data: "QUJD" } });
  });

  it("mendukung Ollama hanya bila diaktifkan dan tanpa header Authorization", async () => {
    const ambil = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", ambil);
    expect(daftarProviderAi({ NODE_ENV: "test" as const }, "parse")).toEqual([]);
    expect(await panggilAi({ task: "parse", messages: [{ role: "user", content: "halo" }] }, { NODE_ENV: "test" as const })).toBeNull();

    const env = { NODE_ENV: "test" as const, OLLAMA_BASE_URL: "http://127.0.0.1:11434/v1/", OLLAMA_MODEL: "qwen2.5" };
    const hasil = await panggilAi({ task: "parse", messages: [{ role: "user", content: "halo" }] }, env);
    expect(hasil?.provider).toBe("ollama");
    expect(ambil.mock.calls[0][0]).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect((ambil.mock.calls[0][1].headers as Record<string, string>).authorization).toBeUndefined();
    expect(JSON.parse(ambil.mock.calls[0][1].body).model).toBe("qwen2.5");
  });

  it("mengurai JSON yang dibungkus code fence atau teks pembuka", () => {
    expect(parseJsonAi('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonAi('Berikut hasilnya: {"a":2} selesai')).toEqual({ a: 2 });
    expect(parseJsonAi("bukan json")).toBeNull();
  });
});
