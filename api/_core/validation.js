/**
 * 입력 검증 유틸리티
 * XSS, SQL Injection, 기타 공격 방지
 */

/**
 * 문자열에서 위험한 HTML 태그 제거
 */
export function sanitizeHtml(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2F;');
}

/**
 * 전화번호 형식 검증
 */
export function isValidPhone(phone) {
  if (!phone) return false;
  const cleaned = phone.replace(/[^0-9]/g, '');
  return /^01[0-9]{8,9}$/.test(cleaned);
}

/**
 * 이메일 형식 검증
 */
export function isValidEmail(email) {
  if (!email) return false;
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email) && email.length <= 254;
}

/**
 * 비밀번호 강도 검증
 */
export function validatePassword(password) {
  const errors = [];

  if (!password || typeof password !== 'string') {
    return { ok: false, errors: ['비밀번호를 입력해주세요'] };
  }

  if (password.length < 8) {
    errors.push('8자 이상이어야 합니다');
  }

  if (password.length > 128) {
    errors.push('128자 이하여야 합니다');
  }

  if (!/[a-zA-Z]/.test(password)) {
    errors.push('영문자를 포함해야 합니다');
  }

  if (!/[0-9]/.test(password)) {
    errors.push('숫자를 포함해야 합니다');
  }

  if (!/[!@#$%^&*(),.?":{}|<>]/.test(password)) {
    errors.push('특수문자를 포함해야 합니다');
  }

  return {
    ok: errors.length === 0,
    errors,
    message: errors.length > 0 ? `비밀번호는 ${errors.join(', ')}` : null,
  };
}

/**
 * 이름 검증 (한글/영문만 허용)
 */
export function isValidName(name) {
  if (!name || typeof name !== 'string') return false;
  if (name.length < 1 || name.length > 50) return false;
  // 한글, 영문, 공백만 허용
  return /^[가-힣a-zA-Z\s]+$/.test(name);
}

/**
 * 학원 코드 검증 (영문 대문자만)
 */
export function isValidAcademyCode(code) {
  if (!code || typeof code !== 'string') return false;
  return /^[A-Z]{2,20}$/.test(code);
}

/**
 * 인증 코드 검증 (6자리 숫자)
 */
export function isValidVerificationCode(code) {
  if (!code) return false;
  const cleaned = String(code).replace(/\s/g, '');
  return /^\d{6}$/.test(cleaned);
}

/**
 * 요청 본문에서 필수 필드 검증
 */
export function validateRequired(body, fields) {
  const missing = [];
  for (const field of fields) {
    if (!body[field] || (typeof body[field] === 'string' && !body[field].trim())) {
      missing.push(field);
    }
  }
  return {
    ok: missing.length === 0,
    missing,
    message: missing.length > 0 ? `필수 항목이 누락되었습니다: ${missing.join(', ')}` : null,
  };
}

/**
 * 문자열 길이 제한
 */
export function truncate(str, maxLength = 1000) {
  if (typeof str !== 'string') return str;
  return str.length > maxLength ? str.substring(0, maxLength) : str;
}

/**
 * 객체의 모든 문자열 값 새니타이즈
 */
export function sanitizeObject(obj) {
  if (!obj || typeof obj !== 'object') return obj;

  const sanitized = {};
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === 'string') {
      sanitized[key] = sanitizeHtml(truncate(value));
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = sanitizeObject(value);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

// ==========================================
// NoSQL (Firestore) Injection Prevention
// ==========================================

/**
 * Firestore 문서 ID 검증
 * - 1~1500 bytes
 * - `/`, `.`, `__` 시작/종료 불가
 * - 특수문자 제한
 */
export function isValidDocumentId(id) {
  if (!id || typeof id !== 'string') return false;
  if (id.length < 1 || id.length > 1500) return false;

  // 금지 패턴
  const forbidden = [
    /^__.*__$/,     // __name__ 등 예약어
    /^\./,          // . 시작
    /\.$/,          // . 종료
    /\//,           // 슬래시 포함
    /\.\./,         // .. 포함 (경로 탐색)
  ];

  for (const pattern of forbidden) {
    if (pattern.test(id)) return false;
  }

  // 허용 문자만 (알파벳, 숫자, 하이픈, 언더스코어, 한글)
  return /^[a-zA-Z0-9_\-가-힣]+$/.test(id);
}

/**
 * Firestore 문서 ID 새니타이즈
 * - 허용되지 않는 문자 제거
 * - 길이 제한
 */
export function sanitizeDocumentId(id) {
  if (!id || typeof id !== 'string') return null;

  // 허용 문자만 남김
  let sanitized = id.replace(/[^a-zA-Z0-9_\-가-힣]/g, '');

  // 길이 제한
  if (sanitized.length > 500) {
    sanitized = sanitized.substring(0, 500);
  }

  // 빈 문자열이면 null 반환
  return sanitized.length > 0 ? sanitized : null;
}

/**
 * Firestore 쿼리 값 검증 (인젝션 방지)
 * - 객체 내 $, . 시작 키 차단 (MongoDB 스타일 오퍼레이터)
 * - 프로토타입 오염 방지
 */
export function sanitizeQueryValue(value) {
  // null, undefined, 기본 타입은 그대로 반환
  if (value === null || value === undefined) return value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;

  // 문자열 길이 제한
  if (typeof value === 'string') {
    return value.length > 10000 ? value.substring(0, 10000) : value;
  }

  // 배열 처리
  if (Array.isArray(value)) {
    return value.slice(0, 100).map(v => sanitizeQueryValue(v));
  }

  // 객체 처리
  if (typeof value === 'object') {
    const sanitized = {};
    const dangerousKeys = ['__proto__', 'constructor', 'prototype'];

    for (const [key, val] of Object.entries(value)) {
      // 위험한 키 차단
      if (dangerousKeys.includes(key)) continue;
      // $ 또는 . 시작 키 차단 (MongoDB 오퍼레이터 스타일)
      if (key.startsWith('$') || key.startsWith('.')) continue;

      sanitized[key] = sanitizeQueryValue(val);
    }
    return sanitized;
  }

  return value;
}

/**
 * 학원 ID 검증 (alphanumeric + underscore)
 */
export function isValidAcademyId(id) {
  if (!id || typeof id !== 'string') return false;
  return /^[a-zA-Z0-9_]{1,100}$/.test(id);
}

/**
 * 월 형식 검증 (YYYY-MM)
 */
export function isValidMonth(month) {
  if (!month || typeof month !== 'string') return false;
  if (!/^\d{4}-\d{2}$/.test(month)) return false;

  const [year, mon] = month.split('-').map(Number);
  return year >= 2020 && year <= 2100 && mon >= 1 && mon <= 12;
}

/**
 * 날짜 형식 검증 (YYYY-MM-DD)
 */
export function isValidDate(date) {
  if (!date || typeof date !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;

  const parsed = new Date(date);
  return !isNaN(parsed.getTime());
}

/**
 * 시간 형식 검증 (HH:MM)
 */
export function isValidTime(time) {
  if (!time || typeof time !== 'string') return false;
  if (!/^\d{2}:\d{2}$/.test(time)) return false;

  const [hour, minute] = time.split(':').map(Number);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

/**
 * 금액 검증 (양수 정수)
 */
export function isValidAmount(amount) {
  if (typeof amount === 'string') {
    amount = parseInt(amount, 10);
  }
  return Number.isInteger(amount) && amount >= 0 && amount <= 100000000;
}

// ==========================================
// 배열 검증 유틸리티
// ==========================================

/**
 * 배열 요소 검증
 * @param {Array} array - 검증할 배열
 * @param {Function} validator - 각 요소 검증 함수 (element) => boolean
 * @param {Object} options - 옵션
 * @param {number} options.maxLength - 최대 길이 (기본: 100)
 * @param {boolean} options.allowEmpty - 빈 배열 허용 (기본: true)
 * @returns {{ ok: boolean, error?: string, invalidIndexes?: number[] }}
 */
export function validateArrayElements(array, validator, options = {}) {
  const { maxLength = 100, allowEmpty = true } = options;

  if (!Array.isArray(array)) {
    return { ok: false, error: 'NOT_AN_ARRAY' };
  }

  if (!allowEmpty && array.length === 0) {
    return { ok: false, error: 'EMPTY_ARRAY' };
  }

  if (array.length > maxLength) {
    return { ok: false, error: 'ARRAY_TOO_LONG', maxLength };
  }

  const invalidIndexes = [];
  for (let i = 0; i < array.length; i++) {
    if (!validator(array[i])) {
      invalidIndexes.push(i);
    }
  }

  if (invalidIndexes.length > 0) {
    return { ok: false, error: 'INVALID_ELEMENTS', invalidIndexes };
  }

  return { ok: true };
}

/**
 * 문서 ID 배열 검증 (classIds, studentIds 등)
 * @param {Array} ids - 검증할 ID 배열
 * @param {Object} options - 옵션
 */
export function validateDocumentIdArray(ids, options = {}) {
  return validateArrayElements(ids, isValidDocumentId, options);
}

/**
 * 금액 정밀 검증 (결제용)
 * @param {number} requestedAmount - 요청 금액
 * @param {number} expectedAmount - 예상 금액
 * @param {number} tolerancePercent - 허용 오차 (기본: 0 = 정확히 일치)
 * @returns {{ ok: boolean, error?: string }}
 */
export function validatePaymentAmount(requestedAmount, expectedAmount, tolerancePercent = 0) {
  // 타입 검증
  if (typeof requestedAmount !== 'number' || typeof expectedAmount !== 'number') {
    return { ok: false, error: 'INVALID_AMOUNT_TYPE' };
  }

  // 음수 검증
  if (requestedAmount < 0 || expectedAmount < 0) {
    return { ok: false, error: 'NEGATIVE_AMOUNT' };
  }

  // 최대 금액 검증 (1억원)
  if (requestedAmount > 100000000 || expectedAmount > 100000000) {
    return { ok: false, error: 'AMOUNT_TOO_LARGE' };
  }

  // 정수 검증 (원 단위)
  if (!Number.isInteger(requestedAmount) || !Number.isInteger(expectedAmount)) {
    return { ok: false, error: 'AMOUNT_NOT_INTEGER' };
  }

  // 정확히 일치해야 하는 경우 (tolerancePercent = 0)
  if (tolerancePercent === 0) {
    if (requestedAmount !== expectedAmount) {
      return {
        ok: false,
        error: 'AMOUNT_MISMATCH',
        requested: requestedAmount,
        expected: expectedAmount,
      };
    }
    return { ok: true };
  }

  // 허용 오차 범위 내 검증
  const tolerance = expectedAmount * (tolerancePercent / 100);
  const minAmount = expectedAmount - tolerance;
  const maxAmount = expectedAmount + tolerance;

  if (requestedAmount < minAmount || requestedAmount > maxAmount) {
    return {
      ok: false,
      error: 'AMOUNT_OUT_OF_TOLERANCE',
      requested: requestedAmount,
      expected: expectedAmount,
      tolerance: tolerancePercent,
    };
  }

  return { ok: true };
}

export default {
  sanitizeHtml,
  isValidPhone,
  isValidEmail,
  validatePassword,
  isValidName,
  isValidAcademyCode,
  isValidVerificationCode,
  validateRequired,
  truncate,
  sanitizeObject,
  // NoSQL injection prevention
  isValidDocumentId,
  sanitizeDocumentId,
  sanitizeQueryValue,
  isValidAcademyId,
  isValidMonth,
  isValidDate,
  isValidTime,
  isValidAmount,
  // Array validation
  validateArrayElements,
  validateDocumentIdArray,
  validatePaymentAmount,
};
