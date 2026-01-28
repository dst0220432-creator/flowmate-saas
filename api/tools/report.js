/**
 * 학생 리포트 생성 API
 * POST /api/tools/report
 *
 * AI 기반 학생 학습 리포트 자동 생성
 */
export const config = { runtime: 'nodejs', maxDuration: 120, memory: 1024 };

import { requireToolAccess, deductAICredits, getToolCost } from '../_core/toolAuth.js';
import { logError } from '../_core/logger.js';

async function callGemini(payload) {
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) throw new Error('MISSING_GOOGLE_API_KEY');

  const { GoogleGenerativeAI } = await import('@google/generative-ai');
  const genai = new GoogleGenerativeAI(apiKey);
  const model = genai.getGenerativeModel({ model: 'gemini-2.0-flash' });

  const { studentName, grade, period, attendance, scores, strengths, weaknesses, teacherComment } = payload;

  const prompt = [
    '당신은 영어학원 선생님의 학생 리포트를 작성하는 어시스턴트입니다.',
    '반드시 한국어로, 학생의 학부모에게 전달되는 메시지 (따뜻하지만 공손하게 구체적)으로 작성하세요.',
    '',
    `학생 이름: ${studentName || '(미상)'}`,
    `학년: ${grade || '(미상)'}`,
    `평가 기간: ${period?.start || ''} ~ ${period?.end || ''}`,
    '',
    '평가 점수 (1-10점):',
    `- 어휘력: ${scores?.vocabulary || '-'}/10`,
    `- 문법: ${scores?.grammar || '-'}/10`,
    `- 독해력: ${scores?.reading || '-'}/10`,
    `- 쓰기: ${scores?.writing || '-'}/10`,
    '',
    `출석률: ${attendance || '-'}%`,
    '',
    `강점: ${strengths?.length ? strengths.join(', ') : '(미입력)'}`,
    `개선 필요 영역: ${weaknesses?.length ? weaknesses.join(', ') : '(미입력)'}`,
    '',
    `선생님 추가 코멘트: ${teacherComment || '(없음)'}`,
    '',
    '작성 규칙:',
    '- 입력된 정보를 바탕으로 종합적인 학습 리포트를 작성하세요.',
    '- 학생의 강점을 먼저 칭찬하고, 개선점을 격려하는 톤으로 기술하세요.',
    '- 구체적인 학습 전략과 다음 달 목표를 제안하세요.',
    '- 학부모가 가정에서 도울 수 있는 방법도 간단히 언급하세요.',
    '- 약 200-300단어 분량으로 작성하세요.',
    '',
    '출력: 리포트 본문만 출력하세요 (인사말 포함).'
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
    studentName: String(body?.studentName || '').trim(),
    grade: String(body?.grade || '').trim(),
    period: body?.period || {},
    attendance: Number(body?.attendance || 0),
    scores: body?.scores || {},
    strengths: Array.isArray(body?.strengths) ? body.strengths : [],
    weaknesses: Array.isArray(body?.weaknesses) ? body.weaknesses : [],
    teacherComment: String(body?.teacherComment || '').trim()
  };

  if (!payload.studentName) {
    return res.status(400).json({ ok: false, error: 'MISSING_STUDENT', message: '학생 이름이 필요합니다' });
  }

  const cost = getToolCost('monthly-report', 4);

  try {
    const report = await callGemini(payload);

    // 크레딧 차감
    let remaining = null;
    try {
      if (gate.academyId) {
        remaining = await deductAICredits(gate.academyId, cost);
      }
    } catch (e) {
      // 크레딧 차감 실패해도 결과는 반환
      return res.status(200).json({
        ok: true,
        report,
        cost,
        remaining: null,
        warning: 'CREDITS_DEDUCT_FAIL'
      });
    }

    return res.status(200).json({ ok: true, report, cost, remaining });
  } catch (e) {
    logError('Report generation error', e);
    return res.status(500).json({
      ok: false,
      error: 'GEMINI_FAIL',
      message: '리포트 생성에 실패했습니다',
      detail: String(e?.message || e)
    });
  }
}
