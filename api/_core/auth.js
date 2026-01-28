/**
 * 인증 유틸리티
 * Flow Mate - 영어학원 SaaS 플랫폼
 */
import { auth, db, collections } from './firebase.js';
import { getDoc, getAuthMapping, setAuthMapping, FieldValue } from './firestore.js';
import crypto from 'crypto';
import { logError } from './logger.js';
import { AUTH } from './constants.js';

// 비밀번호 해시 설정 (NIST SP 800-132 권장 기준)
// PBKDF2-HMAC-SHA512: 최소 210,000 iterations (2023년 기준)
const PBKDF2_ITERATIONS = 210000;
const PBKDF2_KEY_LENGTH = 64;
const PBKDF2_ALGORITHM = 'sha512';

// 사용자 유형
export const UserType = {
  SUPERADMIN: 'superadmin',
  ACADEMY_ADMIN: 'academy_admin',
  TEACHER: 'teacher',
  PARENT: 'parent',
  STUDENT: 'student',
};

/**
 * 비밀번호 해시 생성
 */
export function hashPassword(password, salt = null) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(
    password,
    salt,
    PBKDF2_ITERATIONS,
    PBKDF2_KEY_LENGTH,
    PBKDF2_ALGORITHM
  ).toString('hex');
  return { hash, salt };
}

/**
 * 비밀번호 검증
 */
export function verifyPassword(password, storedHash, storedSalt) {
  const { hash } = hashPassword(password, storedSalt);
  return hash === storedHash;
}

/**
 * 임시 비밀번호 생성 (8자리)
 * 4바이트 = 32비트 엔트로피 = 약 42억 경우의 수
 */
export function generateTempPassword() {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

/**
 * 세션 토큰 생성
 */
export function generateSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * 세션 토큰 저장 (로그인 시)
 * - 기존 세션 무효화 후 새 세션 생성 (세션 고정 공격 방지)
 * - 세션 이력 기록 (감사 로그)
 */
export async function saveSessionToken(userId, sessionToken, metadata = {}) {
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + AUTH.SESSION_EXPIRY_DAYS);

  const userRef = collections.users().doc(userId);
  const userDoc = await userRef.get();

  // 이전 세션 정보 기록 (감사 로그)
  const previousSession = userDoc.exists ? {
    previousToken: userDoc.data().sessionToken ? '***' + userDoc.data().sessionToken.slice(-8) : null,
    previousExpiresAt: userDoc.data().sessionExpiresAt,
  } : null;

  // 새 세션 저장 (기존 세션 자동 무효화)
  await userRef.update({
    sessionToken,
    sessionExpiresAt: expiresAt,
    sessionCreatedAt: FieldValue.serverTimestamp(),
    sessionMetadata: {
      ip: metadata.ip || null,
      userAgent: metadata.userAgent || null,
      createdAt: new Date().toISOString(),
    },
    // 세션 생성 카운터 (비정상적 로그인 시도 탐지용)
    sessionCount: FieldValue.increment(1),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return { previousSession };
}

/**
 * 세션 강제 무효화 (로그아웃 또는 보안 이벤트 시)
 */
export async function invalidateSession(userId) {
  await collections.users().doc(userId).update({
    sessionToken: null,
    sessionExpiresAt: null,
    sessionMetadata: null,
    updatedAt: FieldValue.serverTimestamp(),
  });
}

/**
 * 세션 토큰 검증
 */
export async function verifySessionToken(sessionToken) {
  try {
    // 세션 토큰으로 사용자 찾기
    const usersSnapshot = await collections.users()
      .where('sessionToken', '==', sessionToken)
      .limit(1)
      .get();

    if (usersSnapshot.empty) {
      return { ok: false, error: 'INVALID_SESSION' };
    }

    const userDoc = usersSnapshot.docs[0];
    const userData = userDoc.data();

    // 만료 확인
    if (userData.sessionExpiresAt) {
      const expiresAt = userData.sessionExpiresAt.toDate ? userData.sessionExpiresAt.toDate() : new Date(userData.sessionExpiresAt);
      if (expiresAt < new Date()) {
        return { ok: false, error: 'SESSION_EXPIRED' };
      }
    }

    return {
      ok: true,
      user: {
        id: userDoc.id,
        uid: userDoc.id,
        type: userData.type,
        email: userData.email,
        academyId: userData.academyId,
        parentId: userData.parentId,
        studentId: userData.studentId,
        teacherId: userData.teacherId,
        status: userData.status
      }
    };
  } catch (error) {
    logError('Session token verification error', error);
    return { ok: false, error: 'VERIFICATION_ERROR' };
  }
}

/**
 * Firebase Custom Token 생성
 */
export async function createCustomToken(uid, claims = {}) {
  return auth.createCustomToken(uid, claims);
}

/**
 * ID Token 검증
 */
export async function verifyIdToken(token) {
  try {
    const decoded = await auth.verifyIdToken(token);
    return { ok: true, user: decoded };
  } catch (error) {
    return { ok: false, error: error.code || 'INVALID_TOKEN' };
  }
}

/**
 * HTTP 요청에서 토큰 검증 및 사용자 정보 조회
 * Authorization: Bearer <token> 헤더에서 토큰 추출
 * 세션 토큰(64자 hex) 또는 Firebase ID Token 모두 지원
 */
export async function verifyToken(req) {
  try {
    const authHeader = req.headers?.authorization || req.headers?.Authorization;
    if (!authHeader) {
      return { ok: false, error: 'NO_TOKEN' };
    }

    const token = authHeader.replace('Bearer ', '').trim();
    if (!token) {
      return { ok: false, error: 'NO_TOKEN' };
    }

    // 세션 토큰인지 확인 (64자 hex 형식)
    if (token.length === 64 && /^[a-f0-9]+$/.test(token)) {
      return await verifySessionToken(token);
    }

    // Firebase ID Token 검증
    const decoded = await auth.verifyIdToken(token);

    // users 컬렉션에서 사용자 정보 조회
    const userDoc = await collections.users().doc(decoded.uid).get();
    if (!userDoc.exists) {
      return { ok: false, error: 'USER_NOT_FOUND' };
    }

    const userData = userDoc.data();

    return {
      ok: true,
      user: {
        id: decoded.uid,
        uid: decoded.uid,
        type: userData.type,
        email: userData.email || decoded.email,
        academyId: userData.academyId,
        parentId: userData.parentId,
        studentId: userData.studentId,
        teacherId: userData.teacherId,
        status: userData.status
      }
    };
  } catch (error) {
    logError('Token verification error', error);
    return { ok: false, error: error.code || 'INVALID_TOKEN' };
  }
}

/**
 * 로그인 ID로 사용자 찾기
 */
export async function findUserByLoginId(loginId, academyCode = null) {
  // 1. 이메일 형식인 경우
  if (loginId.includes('@')) {
    const mapping = await getAuthMapping(`email_${loginId.toLowerCase()}`);
    if (mapping) {
      const userDoc = await collections.users().doc(mapping.userId).get();
      if (userDoc.exists) {
        return { id: userDoc.id, ...userDoc.data() };
      }
    }
    return null;
  }

  // 2. 로컬 ID 형식인 경우 (학원코드-전화번호8자리-순번)
  // 예: APPLE-12348426-01, APPLE-98765432-02
  // 학원코드(알파벳)로 시작하는 경우 로컬 ID로 처리
  const localIdPattern = /^[A-Za-z]+-\d+-\d+$/;
  if (localIdPattern.test(loginId) || (loginId.includes('-') && /^[A-Za-z]/.test(loginId))) {
    let localId = loginId.toUpperCase();

    const mapping = await getAuthMapping(`local_${localId}`);
    if (mapping) {
      const userDoc = await collections.users().doc(mapping.userId).get();
      if (userDoc.exists) {
        return { id: userDoc.id, ...userDoc.data() };
      }
    }
    return null;
  }

  // 3. 전화번호 형식인 경우 (학부모)
  // 예: 010-1234-5678, 01012345678
  const phoneClean = loginId.replace(/[^0-9]/g, '');
  if (phoneClean.length >= 10 && phoneClean.startsWith('01')) {
    const mapping = await getAuthMapping(`phone_${phoneClean}`);
    if (mapping) {
      const userDoc = await collections.users().doc(mapping.userId).get();
      if (userDoc.exists) {
        return { id: userDoc.id, ...userDoc.data() };
      }
    }
    return null;
  }

  // 4. 학원코드와 함께 입력된 경우 (로컬 ID 부분만)
  if (academyCode) {
    const localId = `${academyCode.toUpperCase()}-${loginId.toUpperCase()}`;
    const mapping = await getAuthMapping(`local_${localId}`);
    if (mapping) {
      const userDoc = await collections.users().doc(mapping.userId).get();
      if (userDoc.exists) {
        return { id: userDoc.id, ...userDoc.data() };
      }
    }
  }

  return null;
}

/**
 * 사용자 생성
 */
export async function createUser(data) {
  const { type, email, phone, localId, password } = data;

  // 비밀번호 해시
  const { hash, salt } = hashPassword(password);

  // 사용자 문서 생성
  const userRef = collections.users().doc();
  const userId = userRef.id;

  const userData = {
    type,
    status: 'active',
    passwordHash: hash,
    passwordSalt: salt,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    lastLoginAt: null,
  };

  // 타입별 추가 필드
  if (type === UserType.PARENT) {
    userData.parentId = data.parentId;
  } else if (type === UserType.STUDENT) {
    userData.studentId = data.studentId;
    userData.parentId = data.parentId;
  } else if (type === UserType.TEACHER) {
    userData.teacherId = data.teacherId;
  } else if (type === UserType.ACADEMY_ADMIN) {
    userData.academyId = data.academyId;
  } else if (type === UserType.SUPERADMIN) {
    userData.email = email;
  }

  const batch = db.batch();

  // 사용자 문서
  batch.set(userRef, userData);

  // 인증 매핑 생성
  if (email) {
    batch.set(collections.authMappings().doc(`email_${email.toLowerCase()}`), {
      userId,
      type,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  if (phone) {
    const phoneClean = phone.replace(/[^0-9]/g, '');
    batch.set(collections.authMappings().doc(`phone_${phoneClean}`), {
      userId,
      type,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  if (localId) {
    batch.set(collections.authMappings().doc(`local_${localId.toUpperCase()}`), {
      userId,
      type,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  await batch.commit();

  return userId;
}

/**
 * 비밀번호 변경
 */
export async function changePassword(userId, newPassword) {
  const { hash, salt } = hashPassword(newPassword);
  await collections.users().doc(userId).update({
    passwordHash: hash,
    passwordSalt: salt,
    updatedAt: FieldValue.serverTimestamp(),
  });
}

/**
 * 로그인 시간 업데이트
 */
export async function updateLastLogin(userId) {
  await collections.users().doc(userId).update({
    lastLoginAt: FieldValue.serverTimestamp(),
  });
}

/**
 * 강사의 담당 반 ID 목록 조회
 * @returns {string[]} 담당 반 ID 배열 (관리자/슈퍼관리자는 null 반환 = 모든 반 접근)
 */
export async function getTeacherClassIds(user) {
  // 관리자는 모든 반 접근 가능
  if (user.type === UserType.SUPERADMIN || user.type === UserType.ACADEMY_ADMIN) {
    return null; // null = 제한 없음
  }

  // 강사가 아니면 빈 배열 (접근 불가)
  if (user.type !== UserType.TEACHER) {
    return [];
  }

  // 강사의 담당 반 조회
  const academyId = user.academyId;
  const teacherId = user.teacherId;

  if (!academyId || !teacherId) {
    return [];
  }

  try {
    const classIds = new Set();

    // 1. staff 문서의 classIds 조회 (명시적 배정)
    const staffDoc = await collections.staff(academyId).doc(teacherId).get();
    if (staffDoc.exists) {
      const staffData = staffDoc.data();
      (staffData.classIds || []).forEach(id => classIds.add(id));
    }

    // 2. classes 컬렉션에서 teacherId로 배정된 반 조회
    const classesSnap = await collections.classes(academyId)
      .where('teacherId', '==', teacherId)
      .where('isActive', '==', true)
      .get();

    classesSnap.docs.forEach(doc => classIds.add(doc.id));

    return Array.from(classIds);
  } catch (error) {
    logError('getTeacherClassIds error', error, { academyId, teacherId });
    return [];
  }
}

/**
 * 사용자가 특정 반에 접근 가능한지 확인
 */
export async function canAccessClass(user, classId) {
  const allowedClassIds = await getTeacherClassIds(user);

  // null = 제한 없음 (관리자)
  if (allowedClassIds === null) {
    return true;
  }

  return allowedClassIds.includes(classId);
}

/**
 * 사용자가 접근 가능한 반 목록으로 필터링
 */
export async function filterAccessibleClasses(user, classes) {
  const allowedClassIds = await getTeacherClassIds(user);

  // null = 제한 없음 (관리자)
  if (allowedClassIds === null) {
    return classes;
  }

  return classes.filter(c => allowedClassIds.includes(c.id));
}
