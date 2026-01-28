/**
 * 문법 첨삭 API
 * POST /api/tools/grammar
 *
 * 영어 에세이 문법 첨삭 및 교정
 */
export const config = { runtime: 'nodejs', maxDuration: 300, memory: 2048 };

import { requireToolAccess, deductAICredits, getToolCost } from '../_core/toolAuth.js';
import { getGeminiModel } from '../_core/gemini.js';

// 문장 분리 + 과도길이 soft split
function splitSentencesBase(text) {
  const src = String(text || '').trim();
  if (!src) return [];
  try {
    const seg = new Intl.Segmenter('en', { granularity: 'sentence' });
    const a = [];
    for (const { segment } of seg.segment(src)) {
      const s = String(segment || '').trim();
      if (s) a.push(s);
    }
    if (a.length) return a;
  } catch {}
  return src.split(/(?<=[.!?])\s+(?=[A-Z""(])/).map(s => s.trim()).filter(Boolean);
}

function softSplitLongSentence(s, maxLen = 300) {
  const t = String(s || '').trim();
  if (t.length <= maxLen) return [t];

  let parts = t
    .split(/([;:,.])\s+/)
    .reduce((acc, v, i, arr) => {
      if (i % 2 === 0) acc.push(v + (arr[i + 1] || ''));
      return acc;
    }, [])
    .map(x => x.trim())
    .filter(Boolean);

  const out = [];
  let cur = '';
  for (const p of parts) {
    if ((cur + ' ' + p).trim().length > maxLen) {
      if (cur) out.push(cur.trim());
      cur = p;
    } else {
      cur = (cur ? cur + ' ' : '') + p;
    }
  }
  if (cur) out.push(cur.trim());

  return out.flatMap(ch => {
    if (ch.length <= maxLen) return [ch];
    const m = Math.ceil(ch.length / maxLen);
    const size = Math.ceil(ch.length / m);
    const r = [];
    for (let i = 0; i < ch.length; i += size) r.push(ch.slice(i, i + size));
    return r.map(z => z.trim());
  });
}

function splitSentencesPlus(essay) {
  const base = splitSentencesBase(essay);
  return base.flatMap(s => softSplitLongSentence(s, 300));
}

// Gemini 호출 (텍스트-구분자 프로토콜)
const PRIMARY_MODEL = 'gemini-2.0-flash';
const FALLBACK_MODEL = 'gemini-1.5-flash';
const DELIMS = {
  open: '<<<BEGIN>>>',
  corr: '<<<CORRECTED>>>',
  errs: '<<<ERRORS>>>',
  close: '<<<END>>>'
};

function buildPrompt(chunk, prevCtx = '', nextCtx = '') {
  return `
You are an expert English writing TA.

Context (do not rewrite these; for reference only):
[PREV]: ${prevCtx.slice(-160)}
[NEXT]: ${nextCtx.slice(0, 160)}

TASK:
- Input is ONE short sentence or sub-sentence CHUNK.
- Fix grammar/naturalness while preserving meaning.
- Then summarize the main fix in Korean (1 concise sentence, <= 25 tokens).

STRICT OUTPUT FORMAT (plain text, no markdown, no extra lines):
${DELIMS.open}
${DELIMS.corr}
<put corrected sentence here, single line; keep punctuation; no extra commentary>
${DELIMS.errs}
<put ONE Korean sentence about the main fix, concise; no lists; no examples>
${DELIMS.close}

CURRENT CHUNK:
${chunk}
  `.trim();
}

async function getModel(apiKey, modelName) {
  const { GoogleGenerativeAI } = await import('@google/generative-ai');
  const client = new GoogleGenerativeAI(apiKey);
  return client.getGenerativeModel({
    model: modelName,
    generationConfig: {
      temperature: 0.2,
      topP: 0.9,
      maxOutputTokens: 4096
    }
  });
}

function extractTextFromResponse(resp) {
  const r = resp?.response;
  let raw = typeof r?.text === 'function' ? r.text() : (r?.text || '');
  if (!raw && r?.candidates?.[0]?.content?.parts) {
    raw = r.candidates[0].content.parts.map(p => p?.text || '').join('');
  }
  return String(raw || '').trim();
}

function parseDelimitedPayload(raw) {
  const openIdx = raw.indexOf(DELIMS.open);
  const corrIdx = raw.indexOf(DELIMS.corr);
  const errsIdx = raw.indexOf(DELIMS.errs);
  const closeIdx = raw.lastIndexOf(DELIMS.close);
  if (openIdx === -1 || corrIdx === -1 || errsIdx === -1 || closeIdx === -1) return null;

  const corr = raw.slice(corrIdx + DELIMS.corr.length, errsIdx).trim();
  const errs = raw.slice(errsIdx + DELIMS.errs.length, closeIdx).trim();
  if (!corr) return null;
  return { corrected: corr, explanation: errs };
}

async function callOnceWithModel(model, prompt) {
  const resp = await model.generateContent([{ text: prompt }]);
  const raw = extractTextFromResponse(resp);
  return { raw, finishReason: resp?.response?.candidates?.[0]?.finishReason };
}

async function callGeminiChunk(chunk, prevCtx = '', nextCtx = '') {
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) throw new Error('MISSING_GOOGLE_API_KEY');

  const prompt = buildPrompt(chunk, prevCtx, nextCtx);

  // 1차: PRO
  try {
    const modelPro = await getModel(apiKey, PRIMARY_MODEL);
    const { raw, finishReason } = await callOnceWithModel(modelPro, prompt);
    let parsed = parseDelimitedPayload(raw);
    if (parsed) return parsed;
    if (finishReason === 'MAX_TOKENS') {
      return { corrected: String(chunk).trim(), explanation: '모델 출력이 길어 토큰 상한에 걸려 원문을 유지했습니다.' };
    }
  } catch (e) {}

  // 2차: FLASH
  const modelFlash = await getModel(apiKey, FALLBACK_MODEL);
  const { raw, finishReason } = await callOnceWithModel(modelFlash, prompt);
  let parsed = parseDelimitedPayload(raw);
  if (parsed) return parsed;
  if (finishReason === 'MAX_TOKENS') {
    return { corrected: String(chunk).trim(), explanation: '모델 출력이 길어 토큰 상한에 걸려 원문을 유지했습니다.' };
  }

  return { corrected: String(chunk).trim(), explanation: '모델 응답 파싱 실패로 원문을 유지했습니다.' };
}

async function callGeminiWithRetry(chunk, prevCtx, nextCtx, maxAttempts = 3) {
  let lastErr;
  for (let i = 1; i <= maxAttempts; i++) {
    try { return await callGeminiChunk(chunk, prevCtx, nextCtx); }
    catch (e) { lastErr = e; if (i < maxAttempts) await new Promise(r => setTimeout(r, 300 * i)); }
  }
  return { corrected: String(chunk).trim(), explanation: `여러 차례 실패로 원문 유지: ${String(lastErr?.message || lastErr).slice(0, 120)}` };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Only POST' });
  }

  // 인증 확인
  const gate = await requireToolAccess(req);
  if (!gate.ok) {
    return res.status(gate.status).json({ error: gate.error });
  }

  // 입력 파싱
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const essay = String(body?.essay || '').trim();
  if (!essay) {
    return res.status(400).json({ error: 'EMPTY_ESSAY' });
  }

  // 문장 분리
  const chunks = splitSentencesPlus(essay);
  if (!chunks.length) {
    return res.status(400).json({ error: 'NO_SENTENCE_DETECTED' });
  }

  // 순차 처리
  const correctedPieces = [];
  const explanations = [];

  for (let i = 0; i < chunks.length; i++) {
    const cur = chunks[i];
    const prev = chunks[i - 1] || '';
    const next = chunks[i + 1] || '';
    try {
      const { corrected, explanation } = await callGeminiWithRetry(cur, prev, next, 3);
      correctedPieces.push(corrected);
      explanations.push(`(${i + 1}) ${explanation || '—'}`);
    } catch (e) {
      correctedPieces.push(cur);
      explanations.push(`(${i + 1}) [실패] 원문 유지 — ${String(e?.message || e).slice(0, 140)}`);
    }
  }

  const correctedEssay = correctedPieces.join(' ').replace(/\s{2,}/g, ' ').trim();
  const errorsList = explanations;

  // 크레딧 차감
  const cost = getToolCost('grammar', 3);
  let remaining = null;

  try {
    if (gate.academyId) {
      remaining = await deductAICredits(gate.academyId, cost);
    }
  } catch (e) {
    return res.status(200).json({
      corrected: correctedEssay,
      errors: errorsList,
      cost,
      remaining: null,
      warn: 'CREDITS_DEDUCT_FAIL'
    });
  }

  return res.status(200).json({
    corrected: correctedEssay,
    errors: errorsList,
    cost,
    remaining
  });
}
