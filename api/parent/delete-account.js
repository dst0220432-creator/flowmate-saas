/**
 * 계정 삭제 (탈퇴) API
 * POST /api/parent/delete-account
 *
 * GDPR/개인정보보호법 준수를 위한 계정 삭제 기능
 * 학부모 본인만 삭제 가능
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { verifyToken, verifyPassword } from '../_core/auth.js';
import { logInfo, logSecurity, logError } from '../_core/logger.js';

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
      return res.status(401).json({
        ok: false,
        error: 'UNAUTHORIZED',
        message: '로그인이 필요합니다',
      });
    }

    // 학부모만 탈퇴 가능
    if (auth.user.type !== 'parent') {
      return res.status(403).json({
        ok: false,
        error: 'FORBIDDEN',
        message: '학부모 계정만 탈퇴할 수 있습니다',
      });
    }

    const { password, reason } = req.body || {};

    if (!password) {
      return res.status(400).json({
        ok: false,
        error: 'MISSING_PASSWORD',
        message: '비밀번호를 입력해주세요',
      });
    }

    // 사용자 정보 조회
    const userDoc = await collections.users().doc(auth.user.id).get();
    if (!userDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'USER_NOT_FOUND',
        message: '사용자를 찾을 수 없습니다',
      });
    }

    const userData = userDoc.data();

    // 비밀번호 확인
    if (!verifyPassword(password, userData.passwordHash, userData.passwordSalt)) {
      logSecurity('Account deletion failed - wrong password', {
        userId: auth.user.id,
      });
      return res.status(400).json({
        ok: false,
        error: 'WRONG_PASSWORD',
        message: '비밀번호가 올바르지 않습니다',
      });
    }

    const parentId = auth.user.parentId;

    // 학부모 정보 조회
    const parentDoc = await collections.parents().doc(parentId).get();
    const parentData = parentDoc.exists ? parentDoc.data() : {};
    const phone = parentData.phone1?.replace(/[^0-9]/g, '');

    // 배치 작업으로 삭제 진행
    const batch = db.batch();

    // 1. users 컬렉션에서 삭제 (또는 비활성화)
    batch.update(collections.users().doc(auth.user.id), {
      status: 'deleted',
      deletedAt: FieldValue.serverTimestamp(),
      deletionReason: reason || '사용자 요청',
      // 개인정보 마스킹
      passwordHash: 'DELETED',
      passwordSalt: 'DELETED',
      sessionToken: null,
    });

    // 2. auth_mappings에서 전화번호 매핑 삭제
    if (phone) {
      batch.delete(collections.authMappings().doc(`phone_${phone}`));
    }

    // 3. parents 컬렉션 마스킹 (완전 삭제 대신 익명화)
    if (parentDoc.exists) {
      batch.update(collections.parents().doc(parentId), {
        name: '탈퇴회원',
        phone1: 'DELETED',
        phone2: null,
        email: null,
        deletedAt: FieldValue.serverTimestamp(),
        status: 'deleted',
      });
    }

    // 4. 삭제 기록 저장 (감사 로그)
    const deletionLogRef = db.collection('deletion_logs').doc();
    batch.set(deletionLogRef, {
      userId: auth.user.id,
      parentId,
      type: 'parent',
      reason: reason || '사용자 요청',
      requestedAt: FieldValue.serverTimestamp(),
      maskedPhone: phone ? `***${phone.slice(-4)}` : null,
    });

    await batch.commit();

    logInfo('Account deleted', {
      userId: auth.user.id,
      parentId,
      reason,
    });

    return res.status(200).json({
      ok: true,
      message: '계정이 삭제되었습니다. 그동안 이용해 주셔서 감사합니다.',
    });

  } catch (error) {
    logError('Delete account error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}
