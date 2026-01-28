/**
 * 학부모 회원가입 API
 * POST /api/auth/register
 *
 * 액션:
 * - request_verification: SMS 인증 요청
 * - verify_code: 인증번호 확인
 * - register: 회원가입 완료
 */
import { db, collections, isFirebaseInitialized, getInitError, FieldValue } from '../_core/firebase.js';
import { createUser, hashPassword, UserType } from '../_core/auth.js';
import { sendSMS, generateVerifyCode } from '../_core/sms.js';
import { setVerificationCode, verifyCode as verifyStoredCode } from '../_core/verification.js';
import { getAcademyByCode } from '../_core/firestore.js';
import { checkSmsRateLimit, checkRateLimitByIP } from '../_core/rateLimiter.js';
import { logError, logInfo, logSecurity } from '../_core/logger.js';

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
    return res.status(500).json({
      ok: false,
      error: 'SERVER_CONFIG_ERROR',
      message: '서버 설정 오류입니다',
    });
  }

  try {
    const { action } = req.body || {};

    switch (action) {
      case 'request_verification':
        return handleRequestVerification(req, res);
      case 'verify_code':
        return handleVerifyCode(req, res);
      case 'register':
        return handleRegister(req, res);
      default:
        return res.status(400).json({
          ok: false,
          error: 'INVALID_ACTION',
          message: '올바른 액션을 지정해주세요',
        });
    }
  } catch (error) {
    logError('Register error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * SMS 인증번호 요청
 */
async function handleRequestVerification(req, res) {
  const { phone, academyCode } = req.body;

  if (!phone) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_PHONE',
      message: '전화번호를 입력해주세요',
    });
  }

  const phoneClean = phone.replace(/[^0-9]/g, '');

  // SMS Rate Limiting 체크
  const smsRateLimit = checkSmsRateLimit(phoneClean);
  if (!smsRateLimit.ok) {
    logSecurity('SMS rate limit exceeded', { phone: `***${phoneClean.slice(-4)}` });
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

  // 학원코드가 있으면 학원 존재 여부 확인
  if (academyCode) {
    const academy = await getAcademyByCode(academyCode);
    if (!academy) {
      return res.status(404).json({
        ok: false,
        error: 'ACADEMY_NOT_FOUND',
        message: '존재하지 않는 학원 코드입니다',
      });
    }
  }

  // 이미 가입된 전화번호인지 확인
  const existingMapping = await collections.authMappings().doc(`phone_${phoneClean}`).get();
  if (existingMapping.exists) {
    return res.status(409).json({
      ok: false,
      error: 'PHONE_ALREADY_REGISTERED',
      message: '이미 가입된 전화번호입니다',
    });
  }

  // 인증번호 생성 및 저장
  const code = generateVerifyCode();
  const key = `register_${phoneClean}`;

  await setVerificationCode(key, {
    code,
    phone: phoneClean,
    academyCode: academyCode || null,
  });

  // SMS 발송
  const message = `[Flow Mate] 회원가입 인증번호: ${code}\n5분 내에 입력해주세요.`;
  const smsResult = await sendSMS(phone, message);

  if (!smsResult.ok && !smsResult.devMode) {
    return res.status(500).json({
      ok: false,
      error: 'SMS_SEND_FAILED',
      message: 'SMS 발송에 실패했습니다',
    });
  }

  return res.status(200).json({
    ok: true,
    message: '인증번호가 발송되었습니다',
    devMode: smsResult.devMode,
    // 개발 모드에서만 코드 반환
    ...(smsResult.devMode && { code }),
  });
}

/**
 * 인증번호 확인
 */
async function handleVerifyCode(req, res) {
  const { phone, code } = req.body;

  if (!phone || !code) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_FIELDS',
      message: '전화번호와 인증번호를 입력해주세요',
    });
  }

  const phoneClean = phone.replace(/[^0-9]/g, '');
  const key = `register_${phoneClean}`;

  const result = await verifyStoredCode(key, code, { deleteOnSuccess: false });

  if (!result.ok) {
    return res.status(400).json(result);
  }

  return res.status(200).json({
    ok: true,
    message: '인증이 완료되었습니다',
    verified: true,
  });
}

/**
 * 회원가입 완료
 */
async function handleRegister(req, res) {
  const { phone, code, password, name, academyCode } = req.body;

  if (!phone || !code || !password || !name) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_FIELDS',
      message: '필수 정보를 모두 입력해주세요',
    });
  }

  // 비밀번호 유효성 검사 (8자 이상, 영문+숫자+특수문자 조합)
  if (password.length < 8) {
    return res.status(400).json({
      ok: false,
      error: 'PASSWORD_TOO_SHORT',
      message: '비밀번호는 8자 이상이어야 합니다',
    });
  }

  // 비밀번호 복잡성 검사
  const hasLetter = /[a-zA-Z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSpecial = /[!@#$%^&*(),.?":{}|<>]/.test(password);

  if (!hasLetter || !hasNumber || !hasSpecial) {
    return res.status(400).json({
      ok: false,
      error: 'WEAK_PASSWORD',
      message: '비밀번호는 영문, 숫자, 특수문자를 모두 포함해야 합니다',
    });
  }

  const phoneClean = phone.replace(/[^0-9]/g, '');
  const key = `register_${phoneClean}`;

  // 인증 확인
  const verifyResult = await verifyStoredCode(key, code, { deleteOnSuccess: true });
  if (!verifyResult.ok) {
    return res.status(400).json(verifyResult);
  }

  // 비밀번호 해시 생성 (트랜잭션 외부에서 수행 - CPU 작업)
  const { hash, salt } = hashPassword(password);
  const parentId = `P_${phoneClean}`;

  // 트랜잭션으로 원자적 회원가입 처리 (Race Condition 방지)
  let userId;
  try {
    userId = await db.runTransaction(async (transaction) => {
      // 1. 중복 체크 (트랜잭션 내에서 읽기)
      const mappingRef = collections.authMappings().doc(`phone_${phoneClean}`);
      const existingMapping = await transaction.get(mappingRef);

      if (existingMapping.exists) {
        throw new Error('PHONE_ALREADY_REGISTERED');
      }

      // 2. 새 문서 참조 생성
      const parentRef = collections.parents().doc(parentId);
      const userRef = collections.users().doc();

      // 3. parents 컬렉션에 학부모 문서 생성
      transaction.set(parentRef, {
        name,
        phone1: phoneClean,
        academies: [],
        students: [],
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      // 4. users 컬렉션에 인증 사용자 생성
      transaction.set(userRef, {
        type: UserType.PARENT,
        parentId,
        status: 'active',
        passwordHash: hash,
        passwordSalt: salt,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        lastLoginAt: null,
      });

      // 5. auth_mappings에 전화번호 매핑
      transaction.set(mappingRef, {
        userId: userRef.id,
        type: UserType.PARENT,
        createdAt: FieldValue.serverTimestamp(),
      });

      return userRef.id;
    });
  } catch (error) {
    if (error.message === 'PHONE_ALREADY_REGISTERED') {
      return res.status(409).json({
        ok: false,
        error: 'PHONE_ALREADY_REGISTERED',
        message: '이미 가입된 전화번호입니다',
      });
    }
    throw error; // 다른 에러는 상위로 전파
  }

  logInfo('Parent registration completed', { parentId, academyCode: academyCode || null });

  // 학원코드가 있으면 해당 학원에 연결 정보 반환
  let academyInfo = null;
  if (academyCode) {
    const academy = await getAcademyByCode(academyCode);
    if (academy) {
      academyInfo = {
        id: academy.id,
        code: academy.code,
        name: academy.name,
      };
    }
  }

  return res.status(201).json({
    ok: true,
    message: '회원가입이 완료되었습니다',
    parentId,
    academy: academyInfo,
  });
}
