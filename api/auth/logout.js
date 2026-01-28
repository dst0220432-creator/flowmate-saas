/**
 * 로그아웃 API
 * POST /api/auth/logout
 *
 * 세션 토큰 무효화
 */
import { collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { verifyToken, invalidateSession } from '../_core/auth.js';
import { logInfo, logSecurity } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  if (!isFirebaseInitialized()) {
    return res.status(500).json({ ok: false, error: 'SERVER_CONFIG_ERROR' });
  }

  try {
    // 인증 확인
    const auth = await verifyToken(req);
    if (!auth.ok) {
      // 이미 로그아웃된 상태거나 세션이 만료된 경우도 성공으로 처리
      return res.status(200).json({
        ok: true,
        message: '로그아웃되었습니다',
      });
    }

    const userId = auth.user.id;

    // 세션 무효화
    await invalidateSession(userId);

    logInfo('User logged out', { userId });

    return res.status(200).json({
      ok: true,
      message: '로그아웃되었습니다',
    });

  } catch (error) {
    logSecurity('Logout error', { error: error.message });
    // 에러가 발생해도 클라이언트 측에서는 로그아웃된 것으로 처리
    return res.status(200).json({
      ok: true,
      message: '로그아웃되었습니다',
    });
  }
}
