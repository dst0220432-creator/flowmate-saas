/**
 * Rate Limiter
 * SMS 발송 등 비용이 발생하는 작업에 대한 속도 제한
 *
 * 저장소 옵션:
 * - memory: 개발용 (기본값, 서버리스에서는 비효과적)
 * - firestore: 프로덕션용 (영구 저장, 서버리스 환경에 적합)
 * - redis: 고트래픽 환경 (Upstash/Vercel KV 권장, 별도 설정 필요)
 *
 * 환경 변수: RATE_LIMIT_STORE = 'memory' | 'firestore' | 'redis'
 */
import { db, collections, isFirebaseInitialized, FieldValue } from './firebase.js';

// 저장소 타입 (환경 변수로 설정)
// 프로덕션에서는 기본값으로 firestore 사용 (서버리스 환경 대응)
const NODE_ENV = process.env.NODE_ENV || 'development';
const STORE_TYPE = process.env.RATE_LIMIT_STORE || (NODE_ENV === 'production' ? 'firestore' : 'memory');

// 메모리 기반 Rate Limiter (개발/소규모 운영용)
const rateLimitStore = new Map();

// 기본 설정
const DEFAULT_CONFIG = {
  sms: {
    windowMs: 60 * 1000,      // 1분
    maxRequests: 3,           // 1분당 최대 3회
    blockDurationMs: 5 * 60 * 1000,  // 5분 차단
  },
  login: {
    windowMs: 15 * 60 * 1000, // 15분
    maxRequests: 10,          // 15분당 최대 10회
    blockDurationMs: 30 * 60 * 1000, // 30분 차단
  },
  api: {
    windowMs: 60 * 1000,      // 1분
    maxRequests: 100,         // 1분당 100회
    blockDurationMs: 60 * 1000,      // 1분 차단
  }
};

/**
 * Rate limit 체크
 * @param {string} key - 고유 키 (예: 'sms:01012345678', 'login:user@email.com')
 * @param {string} type - 제한 타입 ('sms', 'login', 'api')
 * @returns {{ ok: boolean, remaining: number, resetAt: number, blocked: boolean, error?: string }}
 */
export function checkRateLimit(key, type = 'api') {
  const config = DEFAULT_CONFIG[type] || DEFAULT_CONFIG.api;
  const now = Date.now();
  const storeKey = `${type}:${key}`;

  let record = rateLimitStore.get(storeKey);

  // 레코드가 없으면 새로 생성
  if (!record) {
    record = {
      count: 0,
      windowStart: now,
      blockedUntil: null,
    };
  }

  // 차단 상태 확인
  if (record.blockedUntil && now < record.blockedUntil) {
    const remainingBlock = Math.ceil((record.blockedUntil - now) / 1000);
    return {
      ok: false,
      remaining: 0,
      resetAt: record.blockedUntil,
      blocked: true,
      error: `TOO_MANY_REQUESTS`,
      message: `너무 많은 요청입니다. ${remainingBlock}초 후에 다시 시도해주세요.`,
    };
  }

  // 윈도우가 지났으면 리셋
  if (now - record.windowStart > config.windowMs) {
    record = {
      count: 0,
      windowStart: now,
      blockedUntil: null,
    };
  }

  // 카운트 증가
  record.count++;

  // 제한 초과 확인
  if (record.count > config.maxRequests) {
    record.blockedUntil = now + config.blockDurationMs;
    rateLimitStore.set(storeKey, record);

    const blockSeconds = Math.ceil(config.blockDurationMs / 1000);
    return {
      ok: false,
      remaining: 0,
      resetAt: record.blockedUntil,
      blocked: true,
      error: 'TOO_MANY_REQUESTS',
      message: `요청 한도를 초과했습니다. ${blockSeconds}초 후에 다시 시도해주세요.`,
    };
  }

  // 정상
  rateLimitStore.set(storeKey, record);
  return {
    ok: true,
    remaining: config.maxRequests - record.count,
    resetAt: record.windowStart + config.windowMs,
    blocked: false,
  };
}

/**
 * Rate limit 기록 초기화 (테스트용)
 * @param {string} key
 * @param {string} type
 */
export function resetRateLimit(key, type = 'api') {
  const storeKey = `${type}:${key}`;
  rateLimitStore.delete(storeKey);
}

/**
 * IP 추출 헬퍼
 */
function extractIP(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim()
    || req.headers['x-real-ip']
    || req.connection?.remoteAddress
    || req.socket?.remoteAddress
    || 'unknown';
}

/**
 * IP 기반 Rate Limit 체크 (동기 - 메모리 기반)
 * @param {Request} req - Express request 객체
 * @param {string} type - 제한 타입
 */
export function checkRateLimitByIP(req, type = 'api') {
  return checkRateLimitMemory(extractIP(req), type);
}

/**
 * IP 기반 Rate Limit 체크 (비동기 - 저장소 자동 선택)
 * @param {Request} req - Express request 객체
 * @param {string} type - 제한 타입
 */
export async function checkRateLimitByIPAsync(req, type = 'api') {
  return checkRateLimitAsync(extractIP(req), type);
}

/**
 * 전화번호 기반 SMS Rate Limit 체크 (동기)
 * @param {string} phone - 전화번호
 */
export function checkSmsRateLimit(phone) {
  const phoneClean = phone.replace(/[^0-9]/g, '');
  return checkRateLimitMemory(phoneClean, 'sms');
}

/**
 * 전화번호 기반 SMS Rate Limit 체크 (비동기)
 * @param {string} phone - 전화번호
 */
export async function checkSmsRateLimitAsync(phone) {
  const phoneClean = phone.replace(/[^0-9]/g, '');
  return checkRateLimitAsync(phoneClean, 'sms');
}

/**
 * 로그인 시도 Rate Limit 체크 (동기)
 * @param {string} loginId - 로그인 ID
 */
export function checkLoginRateLimit(loginId) {
  return checkRateLimitMemory(loginId.toLowerCase(), 'login');
}

/**
 * 로그인 시도 Rate Limit 체크 (비동기)
 * @param {string} loginId - 로그인 ID
 */
export async function checkLoginRateLimitAsync(loginId) {
  return checkRateLimitAsync(loginId.toLowerCase(), 'login');
}

// 주기적으로 만료된 레코드 정리 (1시간마다) - 메모리 저장소용
if (typeof setInterval !== 'undefined') {
  setInterval(() => {
    const now = Date.now();
    for (const [key, record] of rateLimitStore.entries()) {
      // 1시간 이상 지난 레코드 삭제
      if (now - record.windowStart > 60 * 60 * 1000) {
        rateLimitStore.delete(key);
      }
    }
  }, 60 * 60 * 1000);
}

// ============================================
// Firestore 기반 Rate Limiter (프로덕션용)
// ============================================

/**
 * Firestore 기반 Rate limit 체크
 * - 서버리스 환경에서 상태 공유 가능
 * - 자동 TTL로 오래된 레코드 정리
 */
async function checkRateLimitFirestore(key, type = 'api') {
  if (!isFirebaseInitialized()) {
    console.warn('Firestore not initialized, falling back to memory rate limiter');
    return checkRateLimitMemory(key, type);
  }

  const config = DEFAULT_CONFIG[type] || DEFAULT_CONFIG.api;
  const now = Date.now();
  const docId = `${type}_${key.replace(/[\/\.]/g, '_')}`;  // Firestore 문서 ID 형식

  try {
    const rateLimitRef = db.collection('_rate_limits').doc(docId);

    // 트랜잭션으로 원자적 업데이트
    const result = await db.runTransaction(async (transaction) => {
      const doc = await transaction.get(rateLimitRef);
      let record = doc.exists ? doc.data() : null;

      // 레코드가 없거나 윈도우가 지났으면 새로 생성
      if (!record || (now - record.windowStart > config.windowMs)) {
        record = {
          count: 0,
          windowStart: now,
          blockedUntil: null,
          expiresAt: new Date(now + 2 * 60 * 60 * 1000), // 2시간 후 TTL
        };
      }

      // 차단 상태 확인
      if (record.blockedUntil && now < record.blockedUntil) {
        return {
          ok: false,
          remaining: 0,
          resetAt: record.blockedUntil,
          blocked: true,
          error: 'TOO_MANY_REQUESTS',
          message: `너무 많은 요청입니다. ${Math.ceil((record.blockedUntil - now) / 1000)}초 후에 다시 시도해주세요.`,
        };
      }

      // 카운트 증가
      record.count++;

      // 제한 초과 확인
      if (record.count > config.maxRequests) {
        record.blockedUntil = now + config.blockDurationMs;
        transaction.set(rateLimitRef, record);

        return {
          ok: false,
          remaining: 0,
          resetAt: record.blockedUntil,
          blocked: true,
          error: 'TOO_MANY_REQUESTS',
          message: `요청 한도를 초과했습니다. ${Math.ceil(config.blockDurationMs / 1000)}초 후에 다시 시도해주세요.`,
        };
      }

      // 정상 - 레코드 업데이트
      transaction.set(rateLimitRef, record);

      return {
        ok: true,
        remaining: config.maxRequests - record.count,
        resetAt: record.windowStart + config.windowMs,
        blocked: false,
      };
    });

    return result;

  } catch (error) {
    console.error('Firestore rate limit error:', error);
    // Firestore 오류 시 메모리 폴백 (서비스 중단 방지)
    return checkRateLimitMemory(key, type);
  }
}

/**
 * 메모리 기반 Rate limit 체크 (기존 함수 이름 변경)
 */
function checkRateLimitMemory(key, type = 'api') {
  const config = DEFAULT_CONFIG[type] || DEFAULT_CONFIG.api;
  const now = Date.now();
  const storeKey = `${type}:${key}`;

  let record = rateLimitStore.get(storeKey);

  // 레코드가 없으면 새로 생성
  if (!record) {
    record = {
      count: 0,
      windowStart: now,
      blockedUntil: null,
    };
  }

  // 차단 상태 확인
  if (record.blockedUntil && now < record.blockedUntil) {
    const remainingBlock = Math.ceil((record.blockedUntil - now) / 1000);
    return {
      ok: false,
      remaining: 0,
      resetAt: record.blockedUntil,
      blocked: true,
      error: `TOO_MANY_REQUESTS`,
      message: `너무 많은 요청입니다. ${remainingBlock}초 후에 다시 시도해주세요.`,
    };
  }

  // 윈도우가 지났으면 리셋
  if (now - record.windowStart > config.windowMs) {
    record = {
      count: 0,
      windowStart: now,
      blockedUntil: null,
    };
  }

  // 카운트 증가
  record.count++;

  // 제한 초과 확인
  if (record.count > config.maxRequests) {
    record.blockedUntil = now + config.blockDurationMs;
    rateLimitStore.set(storeKey, record);

    const blockSeconds = Math.ceil(config.blockDurationMs / 1000);
    return {
      ok: false,
      remaining: 0,
      resetAt: record.blockedUntil,
      blocked: true,
      error: 'TOO_MANY_REQUESTS',
      message: `요청 한도를 초과했습니다. ${blockSeconds}초 후에 다시 시도해주세요.`,
    };
  }

  // 정상
  rateLimitStore.set(storeKey, record);
  return {
    ok: true,
    remaining: config.maxRequests - record.count,
    resetAt: record.windowStart + config.windowMs,
    blocked: false,
  };
}

/**
 * 통합 Rate limit 체크 (환경에 따라 저장소 자동 선택)
 * @param {string} key - 고유 키 (예: 'sms:01012345678', 'login:user@email.com')
 * @param {string} type - 제한 타입 ('sms', 'login', 'api')
 * @returns {Promise<{ ok: boolean, remaining: number, resetAt: number, blocked: boolean, error?: string }>}
 */
export async function checkRateLimitAsync(key, type = 'api') {
  // Firestore 사용 조건: 명시적 설정이거나 프로덕션 기본값
  if (STORE_TYPE === 'firestore') {
    return checkRateLimitFirestore(key, type);
  }

  // 메모리 기반 (개발 환경 기본값)
  return checkRateLimitMemory(key, type);
}

// 동기 함수 checkRateLimit은 line 47에서 이미 export됨
// export { checkRateLimitMemory as checkRateLimit }; // 중복 제거됨

/**
 * Rate limit 기록 초기화 (테스트용)
 * @param {string} key
 * @param {string} type
 */
export async function resetRateLimitAsync(key, type = 'api') {
  const storeKey = `${type}:${key}`;
  rateLimitStore.delete(storeKey);

  // Firestore에서도 삭제
  if (STORE_TYPE === 'firestore' && isFirebaseInitialized()) {
    const docId = `${type}_${key.replace(/[\/\.]/g, '_')}`;
    try {
      await db.collection('_rate_limits').doc(docId).delete();
    } catch (e) {
      // 무시
    }
  }
}

export default {
  // 동기 함수 (메모리 기반 - 개발용)
  checkRateLimit: checkRateLimitMemory,
  resetRateLimit,
  checkRateLimitByIP,
  checkSmsRateLimit,
  checkLoginRateLimit,

  // 비동기 함수 (저장소 자동 선택 - 프로덕션 권장)
  checkRateLimitAsync,
  resetRateLimitAsync,
  checkRateLimitByIPAsync,
  checkSmsRateLimitAsync,
  checkLoginRateLimitAsync,
};
