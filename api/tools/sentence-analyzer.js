/**
 * 문장 분석기 API
 * POST /api/tools/sentence-analyzer
 *
 * 영어 문장 구조 분석 및 어휘 추출
 */
export const config = { runtime: 'nodejs' };

import { requireToolAccess, deductAICredits, getToolCost } from '../_core/toolAuth.js';
import { getGeminiModel } from '../_core/gemini.js';

// JSON 안전 파서
function stripFences(s) {
  return String(s || '')
    .replace(/```(?:json)?/gi, '```')
    .replace(/```/g, '')
    .trim();
}

function tryJson(s) { try { return JSON.parse(s); } catch { return null; } }

function parseJsonAny(text) {
  if (!text) return null;
  const raw = stripFences(text);
  let j = tryJson(raw);
  if (j !== null) return j;
  const a = raw.indexOf('[');
  const b = raw.lastIndexOf(']');
  if (a !== -1 && b !== -1 && b > a) {
    j = tryJson(raw.slice(a, b + 1));
    if (j !== null) return j;
  }
  const c = raw.indexOf('{');
  const d = raw.lastIndexOf('}');
  if (c !== -1 && d !== -1 && d > c) {
    j = tryJson(raw.slice(c, d + 1));
    if (j !== null) return j;
  }
  return null;
}

// 문장 분할
function splitIntoSentences(paragraph) {
  const raw = String(paragraph).replace(/\s+/g, ' ').trim();
  if (!raw) return [];
  const parts = raw.split(/(?<=[.!?]["')\]]?)\s+/g);
  const acc = [];
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    if (acc.length && t.length < 4) {
      acc[acc.length - 1] += ' ' + t;
    } else {
      acc.push(t);
    }
  }
  return acc;
}

// 문장 1개 분석 프롬프트
function buildSentencePrompt(sentence) {
  return [
    '당신은 영어 문장 구조 분석 전문가입니다.',
    '아래 문장을 한국어 학습자가 이해하기 쉽게 분석하세요.',
    '',
    '출력은 JSON으로만, 다음 키만 포함합니다.',
    '{',
    '  "original": "원문 그대로",',
    '  "chunks": ["의미 단위(2~6개)", "..."],   // 청크 배열, 원문 순서 유지',
    '  "translation": "문장 전체의 자연스러운 한국어 해석",',
    '  "analysis": "문장성분/절/구조 핵심을 한국어로 1~2문장"',
    '}',
    '',
    '주의:',
    '- 의미 왜곡 금지, 생략/추가 금지.',
    '- 출력은 반드시 위 JSON 형식 하나만.',
    '',
    '문장:',
    '<<<',
    sentence,
    '>>>'
  ].join('\n');
}

// 어휘 추출 프롬프트
function buildVocabPrompt(paragraph) {
  return [
    '당신은 영어 어휘 튜터입니다.',
    '아래 문단을 이해하기 위해 공부해야 할 Keyword Vocabulary를 문장당 2-3개정도 선정해',
    '',
    '출력은 JSON으로만, 다음 배열 형태:',
    '[',
    '  {"word":"formidable","pos":"형용사","meaning":"가공할, 만만치 않은","note":"난이도 높음"},',
    '  {"word":"articulate","pos":"동사","meaning":"분명히 표현하다"}',
    ']',
    '',
    '규칙:',
    '- word는 원형(lemma).',
    '- pos는 한국어 표기(명사/동사/형용사/부사/숙어 등).',
    '- meaning은 간결한 한국어 뜻.',
    '- note는 선택(파생/관용/다의어 등 힌트).',
    '',
    '문단:',
    '<<<',
    paragraph,
    '>>>'
  ].join('\n');
}

// Gemini 단건 호출
async function callGeminiOnce(model, prompt, { tries = 3 } = {}) {
  let delay = 600;
  for (let i = 0; i < tries; i++) {
    try {
      const out = await model.generateContent([{ text: prompt }]);
      const text = (out?.response?.text && out.response.text()) || '';
      if (text && text.trim()) return text;
      throw new Error('EMPTY_MODEL_TEXT');
    } catch (e) {
      if (i === tries - 1) throw e;
      await new Promise(r => setTimeout(r, delay));
      delay *= 1.8;
    }
  }
  throw new Error('UNREACHABLE');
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
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'INVALID_JSON' }); }
  }
  const paragraph = String(body?.paragraph || '').trim();
  if (!paragraph) {
    return res.status(400).json({ error: 'EMPTY_PARAGRAPH' });
  }

  // 분석 준비
  const cost = getToolCost('sentence-analyzer', 3);
  const model = await getGeminiModel('gemini-2.0-flash');
  const sentences = splitIntoSentences(paragraph);

  // 문장별 분석
  const results = [];
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i];
    const prompt = buildSentencePrompt(s);
    let parsed = null;
    try {
      const text = await callGeminiOnce(model, prompt, { tries: 3 });
      parsed = parseJsonAny(text);
      if (Array.isArray(parsed)) parsed = parsed[0] || null;
    } catch (e) {
      parsed = null;
    }

    if (!parsed || typeof parsed !== 'object') {
      parsed = { original: s, chunks: [], translation: '', analysis: '' };
    } else {
      parsed.original = String(parsed.original || s);
      parsed.translation = String(parsed.translation || '');
      parsed.analysis = String(parsed.analysis || '');
      if (!Array.isArray(parsed.chunks)) {
        const c = parsed.chunks ? String(parsed.chunks) : '';
        parsed.chunks = c ? c.split(/[\/|]/).map(x => x.trim()).filter(Boolean) : [];
      } else {
        parsed.chunks = parsed.chunks.map(x => String(x || '').trim()).filter(Boolean);
      }
    }
    results.push(parsed);
  }

  // 어휘 추출
  let vocab = [];
  try {
    const vocabText = await callGeminiOnce(model, buildVocabPrompt(paragraph), { tries: 3 });
    const arr = parseJsonAny(vocabText);
    if (Array.isArray(arr)) {
      vocab = arr.map(x => ({
        word: String(x?.word || x?.lemma || '').trim(),
        pos: String(x?.pos || '').trim(),
        meaning: String(x?.meaning || x?.korean || '').trim(),
        note: String(x?.note || '').trim()
      })).filter(v => v.word);
    }
  } catch {}

  // 결과 검증
  const okAny = results.length || vocab.length;
  if (!okAny) {
    return res.status(502).json({ error: 'GEMINI_FAIL_AFTER_RETRY', detail: 'EMPTY_MODEL_TEXT' });
  }

  // 크레딧 차감
  let remaining = null;
  try {
    if (gate.academyId) {
      remaining = await deductAICredits(gate.academyId, cost);
    }
  } catch (e) {
    return res.status(200).json({
      sentences: results, vocab,
      cost, remaining: null,
      warning: 'CREDITS_DEDUCT_FAIL'
    });
  }

  return res.status(200).json({
    sentences: results,
    vocab,
    cost,
    remaining
  });
}
