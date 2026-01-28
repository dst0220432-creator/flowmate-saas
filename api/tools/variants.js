/**
 * 변형문제 생성기 API
 * POST /api/tools/variants
 *
 * 수능형 5지선다 문제 생성
 */
export const config = { runtime: 'nodejs' };

import { requireToolAccess, deductAICredits, getToolCost } from '../_core/toolAuth.js';
import { getGeminiModel } from '../_core/gemini.js';
import { logError } from '../_core/logger.js';

function safeParseJSON(text) {
  if (!text) return null;
  const s = String(text);
  const st = Math.min(...[s.indexOf('{'), s.indexOf('[')].filter(x => x >= 0));
  const ed = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
  if (st >= 0 && ed > st) {
    try { return JSON.parse(s.slice(st, ed + 1)); } catch {}
  }
  return null;
}

// 프론트엔드 타입명 → 내부 코드 변환
function typeNameToCode(typeName) {
  const mapping = {
    'summary': 'e',      // 요약문 완성 → 빈칸
    'order': 'k',        // 순서 배열 → 문장 삽입 유사
    'insert': 'k',       // 문장 삽입
    'blank': 'e',        // 빈칸 추론
    'title': 'c',        // 제목 추론 → topic
    'irrelevant': 'h',   // 무관한 문장
    'purpose': 'a',      // 글의 목적
    'main': 'b',         // 주제
    'grammar': 'i',      // 문법
  };
  return mapping[typeName] || typeName || 'e';
}

function typeDescriptor(t) {
  switch (t) {
    case 'a': return 'purpose of the passage';
    case 'b': return 'main idea';
    case 'c': return 'topic';
    case 'd': return 'content NOT consistent';
    case 'e': return 'fill-in-the-blank (use [] for blank)';
    case 'g': return 'word that does NOT fit (mark [1]~[5])';
    case 'h': return 'sentence that does NOT fit (number [1]~[5])';
    case 'i': return 'grammar incorrect option';
    case 'j': return 'implied meaning of [] part';
    case 'k': return 'sentence insertion ([] is the target sentence)';
    default: return 'general CSAT-style MCQ';
  }
}

function buildPrompt({ text, type }) {
  const desc = typeDescriptor(type);
  return [
    'You are a CSAT-style English item writer. Create ONE 5-option MCQ of the requested type.',
    `Type: ${desc}`,
    '',
    'Return JSON array with ONE object of exactly these keys:',
    '[',
    '{',
    '  "q":"질문",',
    '  "passage":"지문(필요시 [] 또는 [1]~[5])",',
    '  "o1":"", "o2":"", "o3":"", "o4":"", "o5":"",',
    '  "answer":"정답 번호", "comment":"한국어 3문장 이내 해설"',
    '}',
    ']',
    '',
    'Rules: Single correct answer. No text outside JSON.',
    'Passage:',
    text
  ].join('\n');
}

async function callGemini(model, prompt) {
  const out = await model.generateContent([{ text: prompt }]);
  const t = (out?.response?.text && out.response.text()) || '';
  if (!t.trim()) throw new Error('EMPTY_MODEL_TEXT');
  return t;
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

  // 요청 파싱
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'INVALID_JSON' }); }
  }

  // 프론트엔드 호환: sourceText와 text 모두 지원
  const text = String(body?.sourceText || body?.text || '').trim();
  // 프론트엔드 호환: types 배열과 type 문자열 모두 지원
  const types = body?.types || (body?.type ? [body.type] : ['summary']);
  const type = typeNameToCode(types[0] || 'summary');
  const difficulty = body?.difficulty || 'medium';
  const count = parseInt(body?.count) || 1;

  if (!text) {
    return res.status(400).json({ ok: false, error: 'EMPTY_TEXT', message: '지문을 입력해주세요' });
  }

  const costPer = getToolCost('variants', 8);

  try {
    const model = await getGeminiModel('gemini-2.0-flash');
    const t = await callGemini(model, buildPrompt({ text, type }));
    const parsed = safeParseJSON(t);

    const items = (Array.isArray(parsed) ? parsed : []).map(x => ({
      q: String(x?.q || ''),
      passage: String(x?.passage || ''),
      o1: String(x?.o1 || ''),
      o2: String(x?.o2 || ''),
      o3: String(x?.o3 || ''),
      o4: String(x?.o4 || ''),
      o5: String(x?.o5 || ''),
      answer: String(x?.answer || ''),
      comment: String(x?.comment || '')
    }));

    if (!items.length) {
      return res.status(502).json({ ok: false, error: 'GEN_EMPTY', message: '문제 생성에 실패했습니다' });
    }

    // 결과를 텍스트로 포맷팅 (프론트엔드 호환)
    const resultText = items.map((item, idx) => {
      return `【문제 ${idx + 1}】\n${item.q}\n\n[지문]\n${item.passage}\n\n① ${item.o1}\n② ${item.o2}\n③ ${item.o3}\n④ ${item.o4}\n⑤ ${item.o5}\n\n정답: ${item.answer}\n해설: ${item.comment}`;
    }).join('\n\n' + '─'.repeat(40) + '\n\n');

    // 생성 단계는 차감 없음 (export 시 차감)
    return res.status(200).json({
      ok: true,
      items,
      result: resultText,
      costPer,
      chargeMode: 'defer'
    });

  } catch (e) {
    logError('Variants error', e);
    return res.status(502).json({
      ok: false,
      error: 'GEN_FAIL',
      message: String(e?.message || e)
    });
  }
}
