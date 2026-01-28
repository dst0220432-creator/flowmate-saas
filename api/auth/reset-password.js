/**
 * 비밀번호 찾기/재설정 API
 * POST /api/auth/reset-password
 *
 * 1. 전화번호로 인증 코드 발송
 * 2. 인증 코드 확인 후 비밀번호 변경
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { hashPassword, verifyPassword, verifyToken, invalidateSession } from '../_core/auth.js';
import { sendSMS, generateVerifyCode } from '../_core/sms.js';
import { setVerificationCode, verifyCode as verifyStoredCode, getVerificationCode } from '../_core/verification.js';
import { getConfig } from '../_core/config.js';
import { checkSmsRateLimit, checkRateLimitByIP } from '../_core/rateLimiter.js';
import { logError, logInfo, logSecurity, logAudit } from '../_core/logger.js';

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
    const { action, loginId, phone, verificationCode, newPassword } = req.body || {};

    // Step 1: 인증 코드 발송 요청
    if (action === 'request_verification') {
      if (!loginId || !phone) {
        return res.status(400).json({
          ok: false,
          error: 'MISSING_FIELDS',
          message: '아이디와 전화번호를 입력해주세요',
        });
      }

      // SMS Rate Limiting 체크
      const phoneClean = phone.replace(/[^0-9]/g, '');
      const smsRateLimit = checkSmsRateLimit(phoneClean);
      if (!smsRateLimit.ok) {
        return res.status(429).json({
          ok: false,
          error: smsRateLimit.error,
          message: smsRateLimit.message,
          retryAfter: Math.ceil((smsRateLimit.resetAt - Date.now()) / 1000),
        });
      }

      // IP 기반 Rate Limiting
      const ipRateLimit = checkRateLimitByIP(req, 'sms');
      if (!ipRateLimit.ok) {
        return res.status(429).json({
          ok: false,
          error: ipRateLimit.error,
          message: ipRateLimit.message,
        });
      }

      // 사용자 찾기
      const phoneClean = phone.replace(/[^0-9]/g, '');
      let userDoc = null;
      let userId = null;
      let userType = null;

      // 이메일로 찾기 (학원관리자, 강사, 슈퍼관리자)
      if (loginId.includes('@')) {
        const mappingDoc = await collections.authMappings().doc(`email_${loginId}`).get();
        if (mappingDoc.exists) {
          userId = mappingDoc.data().userId;
          userType = mappingDoc.data().type;
          userDoc = await collections.users().doc(userId).get();
        }
      }
      // 전화번호로 찾기 (학부모)
      else if (/^01[0-9]-?[0-9]{4}-?[0-9]{4}$/.test(loginId.replace(/[^0-9-]/g, ''))) {
        const loginPhoneClean = loginId.replace(/[^0-9]/g, '');
        const mappingDoc = await collections.authMappings().doc(`phone_${loginPhoneClean}`).get();
        if (mappingDoc.exists) {
          userId = mappingDoc.data().userId;
          userType = mappingDoc.data().type;
          userDoc = await collections.users().doc(userId).get();
        }
      }
      // 학생 아이디로 찾기 (ACADEMY-PHONE8-SEQ)
      else if (/^[A-Z]+-[0-9]{8}-[0-9]{2}$/.test(loginId)) {
        const mappingDoc = await collections.authMappings().doc(`local_${loginId}`).get();
        if (mappingDoc.exists) {
          userId = mappingDoc.data().userId;
          userType = mappingDoc.data().type;
          userDoc = await collections.users().doc(userId).get();
        }
      }

      if (!userDoc || !userDoc.exists) {
        return res.status(404).json({
          ok: false,
          error: 'USER_NOT_FOUND',
          message: '해당 아이디를 찾을 수 없습니다',
        });
      }

      // 전화번호 확인 (사용자 유형에 따라 다르게 처리)
      let registeredPhone = null;

      if (userType === 'parent') {
        const parentDoc = await collections.parents().doc(userDoc.data().parentId).get();
        if (parentDoc.exists) {
          registeredPhone = parentDoc.data().phone1?.replace(/[^0-9]/g, '');
        }
      } else if (userType === 'student') {
        const parentDoc = await collections.parents().doc(userDoc.data().parentId).get();
        if (parentDoc.exists) {
          registeredPhone = parentDoc.data().phone1?.replace(/[^0-9]/g, '');
        }
      } else if (userType === 'academy_admin') {
        // 학원 관리자는 학원 대표번호로 인증
        const academyDoc = await collections.academies().doc(userDoc.data().academyId).get();
        if (academyDoc.exists) {
          registeredPhone = academyDoc.data().phone?.replace(/[^0-9]/g, '');
        }
      } else if (userType === 'teacher') {
        // 강사는 본인 전화번호로 인증 (staff 문서에서 확인)
        const userData = userDoc.data();

        // 단일 학원 강사
        if (userData.academyId && userData.teacherId) {
          const staffDoc = await collections.staff(userData.academyId).doc(userData.teacherId).get();
          if (staffDoc.exists) {
            registeredPhone = staffDoc.data().phone?.replace(/[^0-9]/g, '');
          }
        }
        // 다중 학원 강사
        else if (userData.staffRefs && userData.staffRefs.length > 0) {
          // 첫 번째 학원의 staff 문서에서 전화번호 확인
          const firstRef = userData.staffRefs[0];
          const staffDoc = await collections.staff(firstRef.academyId).doc(firstRef.staffId).get();
          if (staffDoc.exists) {
            registeredPhone = staffDoc.data().phone?.replace(/[^0-9]/g, '');
          }
        }
      } else if (userType === 'superadmin') {
        // 슈퍼관리자는 superadmins 컬렉션에서 전화번호 확인
        const superadminSnap = await collections.superadmins()
          .where('email', '==', loginId)
          .limit(1)
          .get();

        if (!superadminSnap.empty) {
          const superadminData = superadminSnap.docs[0].data();
          registeredPhone = superadminData.phone?.replace(/[^0-9]/g, '');
        }

        // 슈퍼관리자 전화번호가 등록되지 않은 경우
        if (!registeredPhone) {
          return res.status(400).json({
            ok: false,
            error: 'NO_PHONE_REGISTERED',
            message: '슈퍼관리자 계정에 전화번호가 등록되어 있지 않습니다. 관리자에게 문의하세요.',
          });
        }
      }

      if (registeredPhone !== phoneClean) {
        return res.status(400).json({
          ok: false,
          error: 'PHONE_MISMATCH',
          message: '등록된 전화번호와 일치하지 않습니다',
        });
      }

      // 인증 코드 생성 (6자리)
      const code = generateVerifyCode();
      const key = `reset_${userId}`;

      // 인증코드 저장 (환경에 따라 메모리 또는 Firestore)
      await setVerificationCode(key, { code, phone: phoneClean, userId });

      // SMS 발송
      const message = `[Flow Mate] 비밀번호 재설정 인증번호: ${code}\n5분 내에 입력해주세요.`;
      const smsResult = await sendSMS(phone, message);

      return res.status(200).json({
        ok: true,
        message: '인증번호가 발송되었습니다',
        userId: userId,
        // 개발 모드에서만 코드 반환
        ...(smsResult.devMode && { _devCode: code }),
      });
    }

    // Step 2: 비밀번호 재설정
    if (action === 'reset_password') {
      const { userId } = req.body;

      if (!userId || !verificationCode || !newPassword) {
        return res.status(400).json({
          ok: false,
          error: 'MISSING_FIELDS',
          message: '필수 정보를 입력해주세요',
        });
      }

      // 비밀번호 유효성 검사 (8자 이상, 영문+숫자+특수문자 조합)
      if (newPassword.length < 8) {
        return res.status(400).json({
          ok: false,
          error: 'WEAK_PASSWORD',
          message: '비밀번호는 8자 이상이어야 합니다',
        });
      }

      // 비밀번호 복잡성 검사
      const hasLetter = /[a-zA-Z]/.test(newPassword);
      const hasNumber = /[0-9]/.test(newPassword);
      const hasSpecial = /[!@#$%^&*(),.?":{}|<>]/.test(newPassword);

      if (!hasLetter || !hasNumber || !hasSpecial) {
        return res.status(400).json({
          ok: false,
          error: 'WEAK_PASSWORD',
          message: '비밀번호는 영문, 숫자, 특수문자를 모두 포함해야 합니다',
        });
      }

      // 인증 코드 확인 (환경에 따라 메모리 또는 Firestore)
      const key = `reset_${userId}`;
      const verifyResult = await verifyStoredCode(key, verificationCode);

      if (!verifyResult.ok) {
        return res.status(400).json({
          ok: false,
          error: verifyResult.error,
          message: verifyResult.message,
        });
      }

      // 비밀번호 해시 생성
      const { hash, salt } = hashPassword(newPassword);

      // 비밀번호 업데이트
      await collections.users().doc(userId).update({
        passwordHash: hash,
        passwordSalt: salt,
        updatedAt: FieldValue.serverTimestamp(),
      });

      // 기존 세션 무효화 (보안: 비밀번호 변경 시 모든 세션 로그아웃)
      await invalidateSession(userId);

      logInfo('Password reset completed', { userId });

      // 감사 로그 기록 (보안 이벤트)
      await logAudit('password_reset', {
        userId,
        userType: null, // 비밀번호 재설정은 비로그인 상태
        targetId: userId,
        targetType: 'user',
        ip: req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress,
        details: {
          method: 'phone_verification',
          phone: `***${verifyResult.data?.phone?.slice(-4) || '****'}`,
          userAgent: req.headers['user-agent']?.substring(0, 100),
        },
      });

      // 인증 코드는 verifyStoredCode에서 이미 삭제됨

      return res.status(200).json({
        ok: true,
        message: '비밀번호가 변경되었습니다. 다시 로그인해주세요.',
      });
    }

    // 인증된 사용자 비밀번호 변경
    if (action === 'change') {
      const { currentPassword, newPassword: newPwd } = req.body;

      // 인증 확인
      const auth = await verifyToken(req);
      if (!auth.ok) {
        return res.status(401).json({
          ok: false,
          error: 'UNAUTHORIZED',
          message: '로그인이 필요합니다',
        });
      }

      if (!currentPassword || !newPwd) {
        return res.status(400).json({
          ok: false,
          error: 'MISSING_FIELDS',
          message: '현재 비밀번호와 새 비밀번호를 입력해주세요',
        });
      }

      if (newPwd.length < 8) {
        return res.status(400).json({
          ok: false,
          error: 'WEAK_PASSWORD',
          message: '비밀번호는 8자 이상이어야 합니다',
        });
      }

      // 비밀번호 복잡성 검사
      const hasLetter = /[a-zA-Z]/.test(newPwd);
      const hasNumber = /[0-9]/.test(newPwd);
      const hasSpecial = /[!@#$%^&*(),.?":{}|<>]/.test(newPwd);

      if (!hasLetter || !hasNumber || !hasSpecial) {
        return res.status(400).json({
          ok: false,
          error: 'WEAK_PASSWORD',
          message: '비밀번호는 영문, 숫자, 특수문자를 모두 포함해야 합니다',
        });
      }

      // 사용자 조회
      const userDoc = await collections.users().doc(auth.user.id).get();
      if (!userDoc.exists) {
        return res.status(404).json({
          ok: false,
          error: 'USER_NOT_FOUND',
          message: '사용자를 찾을 수 없습니다',
        });
      }

      const userData = userDoc.data();

      // 현재 비밀번호 확인
      if (!verifyPassword(currentPassword, userData.passwordHash, userData.passwordSalt)) {
        logSecurity('Password change failed - wrong password', { userId: auth.user.id });
        return res.status(400).json({
          ok: false,
          error: 'WRONG_PASSWORD',
          message: '현재 비밀번호가 올바르지 않습니다',
        });
      }

      // 새 비밀번호 해시 생성
      const { hash, salt } = hashPassword(newPwd);

      // 비밀번호 업데이트
      await collections.users().doc(auth.user.id).update({
        passwordHash: hash,
        passwordSalt: salt,
        tempPassword: false,
        updatedAt: FieldValue.serverTimestamp(),
      });

      // 기존 세션 무효화 (보안: 비밀번호 변경 시 재로그인 필요)
      await invalidateSession(auth.user.id);

      logInfo('Password changed', { userId: auth.user.id });

      // 감사 로그 기록 (보안 이벤트)
      await logAudit('password_change', {
        userId: auth.user.id,
        userType: auth.user.type,
        targetId: auth.user.id,
        targetType: 'user',
        ip: req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress,
        details: {
          method: 'authenticated',
          userAgent: req.headers['user-agent']?.substring(0, 100),
        },
      });

      return res.status(200).json({
        ok: true,
        message: '비밀번호가 변경되었습니다. 다시 로그인해주세요.',
      });
    }

    return res.status(400).json({
      ok: false,
      error: 'INVALID_ACTION',
      message: 'action은 request_verification, reset_password, 또는 change여야 합니다',
    });

  } catch (error) {
    logError('Reset password error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}
