/**
 * 학원 공개 정보 조회 API
 * GET /api/academy/public/:code
 */
import { getAcademyByCode } from '../../_core/firestore.js';
import { logError } from '../../_core/logger.js';

export default async function handler(req, res) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  try {
    const { code } = req.query;

    if (!code) {
      return res.status(400).json({
        ok: false,
        error: 'MISSING_CODE',
        message: '학원 코드가 필요합니다',
      });
    }

    const academy = await getAcademyByCode(code);

    if (!academy) {
      return res.status(404).json({
        ok: false,
        error: 'ACADEMY_NOT_FOUND',
        message: '학원을 찾을 수 없습니다',
      });
    }

    // 공개 정보만 반환
    return res.status(200).json({
      ok: true,
      id: academy.id,
      code: academy.code,
      name: academy.name,
      branding: academy.branding || {},
    });
  } catch (error) {
    logError('Get academy public info error', error, { code });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}
