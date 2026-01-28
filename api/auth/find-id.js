/**
 * 아이디 찾기 API
 * POST /api/auth/find-id
 *
 * 1. 전화번호로 인증 코드 발송
 * 2. 인증 코드 확인 후 해당 번호로 등록된 계정 목록 반환
 */
import { db, collections, isFirebaseInitialized } from '../_core/firebase.js';
import { sendSMS, generateVerifyCode } from '../_core/sms.js';
import { setVerificationCode, verifyCode } from '../_core/verification.js';
import { getConfig } from '../_core/config.js';
import { checkSmsRateLimit, checkRateLimitByIP } from '../_core/rateLimiter.js';
import { logError, logDebug } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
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
    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch { body = {}; }
    }

    const { action, phone, verificationCode } = body || {};

    if (!phone) {
      return res.status(400).json({
        ok: false,
        error: 'MISSING_PHONE',
        message: '전화번호를 입력해주세요'
      });
    }

    const phoneClean = phone.replace(/[^0-9]/g, '');

    const config = getConfig();

    // Step 1: 인증 코드 발송 요청
    if (action === 'request_verification') {
      // SMS Rate Limiting 체크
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

      // 인증 코드 생성 (6자리)
      const code = generateVerifyCode();
      const key = `findid_${phoneClean}`;

      // 인증코드 저장 (환경에 따라 메모리 또는 Firestore)
      await setVerificationCode(key, { code, phone: phoneClean });

      if (config.logLevel === 'debug') {
        logDebug('인증 저장', { key, code });
      }

      // SMS 발송
      const message = `[Flow Mate] 아이디 찾기 인증번호: ${code}\n5분 내에 입력해주세요.`;
      const smsResult = await sendSMS(phone, message);

      return res.status(200).json({
        ok: true,
        message: '인증번호가 발송되었습니다',
        // 개발 모드에서만 코드 반환
        ...(smsResult.devMode && { _devCode: code }),
      });
    }

    // Step 2: 인증 코드 확인 및 아이디 조회
    if (action === 'find_id') {
      if (!verificationCode) {
        return res.status(400).json({
          ok: false,
          error: 'MISSING_CODE',
          message: '인증번호를 입력해주세요'
        });
      }

      // 인증코드 검증 (환경에 따라 메모리 또는 Firestore)
      const key = `findid_${phoneClean}`;
      const verifyResult = await verifyCode(key, verificationCode);

      if (!verifyResult.ok) {
        return res.status(400).json({
          ok: false,
          error: verifyResult.error,
          message: verifyResult.message,
        });
      }

      // 인증 성공 - 해당 번호로 등록된 계정 찾기
      const accounts = [];

      // 1. 학부모 계정 찾기 (전화번호 = 아이디)
      const parentMappingDoc = await collections.authMappings().doc(`phone_${phoneClean}`).get();
      if (parentMappingDoc.exists) {
        const mappingData = parentMappingDoc.data();
        const userDoc = await collections.users().doc(mappingData.userId).get();
        if (userDoc.exists) {
          const userData = userDoc.data();
          // 전화번호 형식 포맷팅
          const formattedPhone = phoneClean.replace(/(\d{3})(\d{4})(\d{4})/, '$1-$2-$3');
          accounts.push({
            type: 'parent',
            typeLabel: '학부모',
            loginId: formattedPhone,
            createdAt: userData.createdAt
          });
        }
      }

      // 2. 학원관리자/강사 계정 찾기 (이메일로 로그인)
      // users에서 해당 전화번호를 가진 학원/강사 찾기

      // 학원 관리자 찾기 (학원 대표번호와 일치하는 경우)
      const academiesSnap = await collections.academies()
        .where('phone', '==', phone)
        .get();

      for (const academyDoc of academiesSnap.docs) {
        const academy = academyDoc.data();
        if (academy.adminUserId) {
          const adminUserDoc = await collections.users().doc(academy.adminUserId).get();
          if (adminUserDoc.exists) {
            const adminData = adminUserDoc.data();
            accounts.push({
              type: 'academy_admin',
              typeLabel: '학원 관리자',
              loginId: adminData.email,
              academyName: academy.name,
              createdAt: adminData.createdAt
            });
          }
        }
      }

      // 3. 학생 계정 찾기 (학부모 전화번호로 등록된 학생들)
      // 먼저 해당 전화번호를 가진 학부모 찾기
      const parentsSnap = await collections.parents()
        .where('phone1', '==', phone)
        .get();

      for (const parentDoc of parentsSnap.docs) {
        const parentId = parentDoc.id;

        // 해당 학부모의 학생들 찾기 (모든 학원에서)
        const academiesAllSnap = await collections.academies().get();

        for (const academyDoc of academiesAllSnap.docs) {
          const enrollmentsSnap = await collections.enrollments(academyDoc.id)
            .where('parentId', '==', parentId)
            .get();

          for (const enrollmentDoc of enrollmentsSnap.docs) {
            const enrollment = enrollmentDoc.data();
            if (enrollment.localId) {
              // localId로 매핑된 사용자 확인
              const localMappingDoc = await collections.authMappings().doc(`local_${enrollment.localId}`).get();
              if (localMappingDoc.exists) {
                const academyData = academyDoc.data();
                accounts.push({
                  type: 'student',
                  typeLabel: '학생',
                  loginId: enrollment.localId,
                  studentName: enrollment.studentName,
                  academyName: academyData.name,
                  createdAt: enrollment.createdAt
                });
              }
            }
          }
        }
      }

      // 인증 코드는 verifyCode에서 이미 삭제됨

      if (accounts.length === 0) {
        return res.status(404).json({
          ok: false,
          error: 'NO_ACCOUNT_FOUND',
          message: '해당 전화번호로 등록된 계정이 없습니다'
        });
      }

      // 아이디 일부 마스킹
      const maskedAccounts = accounts.map(acc => ({
        ...acc,
        loginId: maskLoginId(acc.loginId, acc.type)
      }));

      return res.status(200).json({
        ok: true,
        accounts: maskedAccounts,
        message: `${accounts.length}개의 계정을 찾았습니다`
      });
    }

    return res.status(400).json({
      ok: false,
      error: 'INVALID_ACTION',
      message: 'action은 request_verification 또는 find_id여야 합니다'
    });

  } catch (error) {
    logError('Find ID error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다'
    });
  }
}

/**
 * 아이디 마스킹 (보안)
 */
function maskLoginId(loginId, type) {
  if (!loginId) return '';

  if (type === 'parent') {
    // 전화번호: 010-****-1234
    const parts = loginId.split('-');
    if (parts.length === 3) {
      return `${parts[0]}-****-${parts[2]}`;
    }
    return loginId.slice(0, 3) + '****' + loginId.slice(-4);
  }

  if (type === 'student') {
    // localId: APPLE-****8426-01
    const parts = loginId.split('-');
    if (parts.length === 3) {
      return `${parts[0]}-****${parts[1].slice(-4)}-${parts[2]}`;
    }
    return loginId;
  }

  if (type === 'academy_admin' || type === 'teacher') {
    // 이메일: app**@flowmate.com
    const [local, domain] = loginId.split('@');
    if (local && domain) {
      const maskedLocal = local.slice(0, 3) + '**';
      return `${maskedLocal}@${domain}`;
    }
    return loginId;
  }

  return loginId;
}
