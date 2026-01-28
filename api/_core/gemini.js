/**
 * Gemini AI 클라이언트
 * Flow Mate - 영어학원 SaaS 플랫폼
 */
import { GoogleGenerativeAI } from '@google/generative-ai';

const MODEL = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
const RETRIES = 3;

/**
 * Gemini 텍스트 생성
 */
export async function geminiText(prompt, { temp = 0.25, max = 2048 } = {}) {
  const key = process.env.GOOGLE_API_KEY;
  if (!key) throw new Error('MISSING GOOGLE_API_KEY');

  const model = new GoogleGenerativeAI(key).getGenerativeModel({ model: MODEL });
  let last;

  for (let i = 0; i < RETRIES; i++) {
    try {
      const r = await model.generateContent({
        contents: [{ role: 'user', parts: [{ text: String(prompt) }] }],
        generationConfig: { temperature: temp, maxOutputTokens: max, responseMimeType: 'text/plain' }
      });
      const t = r?.response?.text?.() || '';
      if (t.trim()) return t.trim();
      last = new Error('EMPTY_TEXT');
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/**
 * Gemini 모델 인스턴스 생성
 */
export async function getGeminiModel(modelName = null) {
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) throw new Error('MISSING_GOOGLE_API_KEY');

  const client = new GoogleGenerativeAI(apiKey);
  return client.getGenerativeModel({
    model: modelName || MODEL,
    generationConfig: {
      temperature: 0.3,
      topP: 0.9,
      maxOutputTokens: 4096
    }
  });
}

/**
 * Gemini API 직접 호출 (REST)
 */
export async function callGemini({ prompt, system }) {
  const key = process.env.GOOGLE_API_KEY;
  if (!key) throw new Error('MISSING_GOOGLE_API_KEY');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${key}`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    systemInstruction: system ? { role: 'system', parts: [{ text: system }] } : undefined,
    generationConfig: { temperature: 0.3, topK: 32, topP: 0.9, maxOutputTokens: 1024 }
  };

  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Gemini ' + r.status + ': ' + JSON.stringify(d));

  const text = d?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim() || '';
  if (!text) throw new Error('EMPTY_TEXT');
  return text;
}
