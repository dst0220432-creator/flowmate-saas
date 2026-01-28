/**
 * AI 크레딧 조회 API
 * GET /api/academy/credits
 */
import { collections, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken } from '../_core/auth.js';
import { logError } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  if (!isFirebaseInitialized()) {
    return res.status(500).json({ ok: false, error: 'SERVER_CONFIG_ERROR' });
  }

  // 인증 확인
  const auth = await verifyToken(req);
  if (!auth.ok) {
    return res.status(401).json({ ok: false, error: auth.error || 'UNAUTHORIZED' });
  }

  const user = auth.user;

  // 슈퍼관리자는 별도 처리
  if (user.type === 'superadmin') {
    return res.status(200).json({
      ok: true,
      balance: 999999,
      monthlyLimit: 999999
    });
  }

  // 학원 ID 필요
  if (!user.academyId) {
    return res.status(400).json({ ok: false, error: 'NO_ACADEMY_ID' });
  }

  try {
    const academyDoc = await collections.academies().doc(user.academyId).get();
    if (!academyDoc.exists) {
      return res.status(404).json({ ok: false, error: 'ACADEMY_NOT_FOUND' });
    }

    const academy = academyDoc.data();
    const aiCredits = academy.aiCredits || { balance: 0, monthlyLimit: 0 };

    return res.status(200).json({
      ok: true,
      balance: aiCredits.balance || 0,
      monthlyLimit: aiCredits.monthlyLimit || 0
    });

  } catch (error) {
    logError('Credits fetch error', error, { academyId: user.academyId });
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}
