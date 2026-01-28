/**
 * 인증코드 저장소
 * Flow Mate - 영어학원 SaaS 플랫폼
 *
 * 환경에 따라 메모리 또는 Firestore 사용
 * - development: 메모리 (서버 재시작시 초기화)
 * - production: Firestore (영구 저장, 자동 만료)
 */

import { getConfig } from './config.js';
import { db, FieldValue, isFirebaseInitialized } from './firebase.js';

// 메모리 저장소 (개발용)
const memoryStore = new Map();

// Firestore 컬렉션 이름
const COLLECTION_NAME = 'verification_codes';

/**
 * 인증코드 저장
 */
export async function setVerificationCode(key, data) {
  const config = getConfig();
  const expiresAt = Date.now() + (config.verificationExpires * 1000);

  const record = {
    ...data,
    expiresAt,
    attempts: 0,
    createdAt: Date.now(),
  };

  if (config.verificationStorage === 'firestore' && isFirebaseInitialized()) {
    // Firestore 저장
    await db.collection(COLLECTION_NAME).doc(key).set({
      ...record,
      expiresAt: new Date(expiresAt),
      createdAt: FieldValue.serverTimestamp(),
    });
  } else {
    // 메모리 저장
    memoryStore.set(key, record);
  }

  return record;
}

/**
 * 인증코드 조회
 */
export async function getVerificationCode(key) {
  const config = getConfig();

  if (config.verificationStorage === 'firestore' && isFirebaseInitialized()) {
    // Firestore 조회
    const doc = await db.collection(COLLECTION_NAME).doc(key).get();
    if (!doc.exists) return null;

    const data = doc.data();
    // Timestamp를 밀리초로 변환
    return {
      ...data,
      expiresAt: data.expiresAt?.toMillis?.() || data.expiresAt,
      createdAt: data.createdAt?.toMillis?.() || data.createdAt,
    };
  } else {
    // 메모리 조회
    return memoryStore.get(key) || null;
  }
}

/**
 * 인증코드 삭제
 */
export async function deleteVerificationCode(key) {
  const config = getConfig();

  if (config.verificationStorage === 'firestore' && isFirebaseInitialized()) {
    await db.collection(COLLECTION_NAME).doc(key).delete();
  } else {
    memoryStore.delete(key);
  }
}

/**
 * 시도 횟수 증가
 */
export async function incrementAttempts(key) {
  const config = getConfig();

  if (config.verificationStorage === 'firestore' && isFirebaseInitialized()) {
    await db.collection(COLLECTION_NAME).doc(key).update({
      attempts: FieldValue.increment(1),
    });
  } else {
    const record = memoryStore.get(key);
    if (record) {
      record.attempts = (record.attempts || 0) + 1;
    }
  }
}

/**
 * 만료된 코드 정리 (개발용 - 메모리)
 */
export function cleanupExpiredCodes() {
  const now = Date.now();
  for (const [key, record] of memoryStore) {
    if (record.expiresAt < now) {
      memoryStore.delete(key);
    }
  }
}

/**
 * 인증코드 검증 헬퍼
 */
export async function verifyCode(key, inputCode, options = {}) {
  const { maxAttempts = 5, deleteOnSuccess = true } = options;

  const stored = await getVerificationCode(key);

  if (!stored) {
    return { ok: false, error: 'NOT_FOUND', message: '인증 요청을 먼저 해주세요' };
  }

  // 만료 확인
  if (Date.now() > stored.expiresAt) {
    await deleteVerificationCode(key);
    return { ok: false, error: 'EXPIRED', message: '인증번호가 만료되었습니다' };
  }

  // 시도 횟수 확인
  if (stored.attempts >= maxAttempts) {
    return { ok: false, error: 'TOO_MANY_ATTEMPTS', message: '인증 시도 횟수를 초과했습니다' };
  }

  // 코드 확인
  if (stored.code !== inputCode) {
    await incrementAttempts(key);
    return { ok: false, error: 'INVALID_CODE', message: '인증번호가 일치하지 않습니다' };
  }

  // 성공시 삭제
  if (deleteOnSuccess) {
    await deleteVerificationCode(key);
  }

  return { ok: true, data: stored };
}

// 개발 환경에서 주기적으로 만료된 코드 정리 (5분마다)
if (process.env.NODE_ENV !== 'production') {
  setInterval(cleanupExpiredCodes, 5 * 60 * 1000);
}
