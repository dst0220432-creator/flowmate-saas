/**
 * 월간 리포트 생성 API
 * POST /api/tools/monthly-report
 *
 * 학생별 월간 성취 리포트 자동 작성
 */
export const config = { runtime: 'nodejs', maxDuration: 120, memory: 1024 };

import { requireToolAccess, deductAICredits, getToolCost } from '../_core/toolAuth.js';
import { getGeminiModel } from '../_core/gemini.js';

async function callGemini(payload) {
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) throw new Error('MISSING_GOOGLE_API_KEY');

  const { GoogleGenerativeAI } = await import('@google/generative-ai');
  const genai = new GoogleGenerativeAI(apiKey);
  const model = genai.getGenerativeModel({ model: 'gemini-2.0-flash' });

  const { student, month, targetWords, extraTrain, scales } = payload;
  const used = Object.values(scales || {}).filter(s => s && s.include);
  const lines = used.map(s => `- ${s.label}: ${s.score}/10`);

  const prompt = [
    '당신은 영어학원 선생님의 월간 성취 리포트를 작성하는 어시스턴트입니다.',
    '반드시 한국어로, 학생의 학부모에게 전달되는 메시지 (따뜻하지만 공손하게 구체적)으로 작성하세요.',
    '',
    `학생 이름: ${student || '(미상)'}`,
    `월(YYYY-MM): ${month || '(미상)'}`,
    '',
    '평가 척도(체크된 항목만, 0~10점):',
    ...(lines.length ? lines : ['- (선택된 척도 없음)']),
    '',
    `추가 훈련 필요한 부분(선택): ${extraTrain || '(미입력)'}`,
    '',
    '작성 규칙:',
    '- 입력된 척도와 점수, 추가 훈련 정보만을 근거로 작성하세요.',
    '- 학생의 강점과 개선 포인트를 균형 있게 기술하되, 점수는 언어적으로 풀어내세요.',
    '- 구체적 행동/학습 전략을 제안하세요.',
    '- 결과는 최종 리포트 본문 텍스트만 출력하세요.',
    `- 목표 분량: 약 ${Math.min(Math.max(Number(targetWords || 200), 80), 1000)} 단어 수준.`,
    '',
    '출력: 최종 리포트 본문만.'
  ].join('\n');

  const resp = await model.generateContent([{ text: prompt }]);
  const text = resp?.response?.text?.() || '';
  const cleaned = String(text).trim();
  if (!cleaned) throw new Error('EMPTY_MODEL_TEXT');
  return cleaned;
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

  // 인증
  const gate = await requireToolAccess(req);
  if (!gate.ok) {
    return res.status(gate.status).json({ error: gate.error });
  }

  // 입력 파싱
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'INVALID_JSON' }); }
  }

  const payload = {
    student: String(body?.student || '').trim(),
    month: String(body?.month || '').trim(),
    targetWords: Number(body?.targetWords || 200),
    extraTrain: String(body?.extraTrain || '').trim(),
    scales: body?.scales || {}
  };

  if (!payload.student) {
    return res.status(400).json({ error: 'MISSING_STUDENT' });
  }

  const cost = getToolCost('monthly-report', 4);

  // 크레딧 차감
  let remaining;
  try {
    if (gate.academyId) {
      remaining = await deductAICredits(gate.academyId, cost);
    }
  } catch (e) {
    return res.status(402).json({ error: 'CREDITS_DEDUCT_FAIL', detail: String(e?.message || e) });
  }

  try {
    const report = await callGemini(payload);
    return res.status(200).json({ report, cost, remaining });
  } catch (e) {
    return res.status(500).json({ error: 'GEMINI_FAIL', detail: String(e?.message || e) });
  }
}
