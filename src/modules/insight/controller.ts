import type { NextRequest } from "next/server";
import { pemilikRequest, tolakPeran } from "@/lib/auth";
import { bacaBody } from "@/lib/api";
import { batasi, ipDariRequest } from "@/lib/rate-limit";
import { galat, ok } from "./view";
import { daftarUsulanAi, putuskanUsulanAi, tanyaInsight } from "./model";

export async function postInsight(req: NextRequest) {
  const auth = await pemilikRequest(req);
  if ("tolak" in auth) return auth.tolak;
  const userId = auth.userId;
  const batas = batasi(`insight:${ipDariRequest(req)}`, 10, 60_000);
  if (!batas.boleh) {
    return Response.json(
      { ok: false, error: `Terlalu banyak permintaan AI. Coba lagi dalam ${batas.detikTunggu} detik.` },
      { status: 429, headers: { "Retry-After": String(batas.detikTunggu) } },
    );
  }
  try {
    const body = await bacaBody(req);
    const pertanyaan = typeof body.pertanyaan === "string" ? body.pertanyaan.trimStart() : "";
    const tanpaAksi =
      body.tanpaAksi === true || pertanyaan.startsWith("Kembalikan JSON valid");
    const hasil = await tanyaInsight(body.pertanyaan, userId, { izinkanAksi: !tanpaAksi });
    return ok({
      jawaban: hasil.jawaban,
      pertanyaan: hasil.pertanyaan,
      ...(hasil.usulan ? { usulan: hasil.usulan } : {}),
    });
  } catch (e) {
    return galat(e);
  }
}

export async function getUsulanInsight(req: NextRequest) {
  const auth = await pemilikRequest(req);
  if ("tolak" in auth) return auth.tolak;
  try {
    return ok({ usulan: await daftarUsulanAi(auth.userId) });
  } catch (e) {
    return galat(e);
  }
}

export async function postUsulanInsight(req: NextRequest) {
  const auth = await pemilikRequest(req);
  if ("tolak" in auth) return auth.tolak;
  const tolak = tolakPeran(auth, "tulis");
  if (tolak) return tolak;
  try {
    const body = await bacaBody(req);
    return ok(await putuskanUsulanAi(body, auth.userId));
  } catch (e) {
    return galat(e);
  }
}
