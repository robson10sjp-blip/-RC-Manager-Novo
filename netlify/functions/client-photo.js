import { getStore } from "@netlify/blobs";
import OpenAI from "openai";
import { createCertificateProvider } from "../ai/auth.js";
import { handleClientPhoto, PHOTO_PROMPT } from "../ai/clientPhoto.js";

const getCertificates = createCertificateProvider();
function resolveStore() {
  try {
    const blobs = getStore({ name: "client-photo-usage", consistency: "strong" });
    return { get: (key) => blobs.get(key), set: (key, value) => blobs.set(key, String(value)) };
  } catch { return null; }
}

async function recognize(image) {
  // As credenciais do AI Gateway são injetadas no runtime do Netlify; nunca no navegador.
  if (!process.env.OPENAI_BASE_URL) throw new Error("gateway_unavailable");
  const client = new OpenAI({ timeout: 28000, maxRetries: 0 });
  const response = await client.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [{ role: "system", content: PHOTO_PROMPT }, { role: "user", content: [
      { type: "text", text: "Leia esta ficha. Retorne somente o JSON solicitado." },
      { type: "image_url", image_url: { url: image, detail: "high" } },
    ] }],
    response_format: { type: "json_object" },
    max_completion_tokens: 550,
    temperature: 0,
  });
  return JSON.parse(response.choices?.[0]?.message?.content || "null");
}

export default async (request) => handleClientPhoto(request, {
  env: process.env, store: resolveStore(), getCertificates,
  recognize: process.env.OPENAI_BASE_URL ? recognize : null,
});
export const config = {};
