/**
 * 상수 정의
 * Flow Mate - 영어학원 SaaS 플랫폼
 *
 * 하드코딩된 매직 넘버를 중앙 집중 관리
 */

// ============================================
// 인증 관련
// ============================================
export const AUTH = {
  SESSION_EXPIRY_DAYS: 7,           // 세션 만료 일수
  TEMP_PASSWORD_BYTES: 4,           // 임시 비밀번호 바이트 (8자리 hex)
  VERIFICATION_CODE_LENGTH: 6,      // 인증 코드 길이
  VERIFICATION_EXPIRES_SEC: 300,    // 인증 코드 만료 (5분)
  MIN_PASSWORD_LENGTH: 8,           // 최소 비밀번호 길이
  MAX_PASSWORD_LENGTH: 100,         // 최대 비밀번호 길이
};

// ============================================
// Rate Limiting
// ============================================
export const RATE_LIMIT = {
  SMS: {
    WINDOW_MS: 60 * 1000,           // 1분
    MAX_REQUESTS: 3,                // 1분당 최대 3회
    BLOCK_DURATION_MS: 5 * 60 * 1000, // 5분 차단
  },
  LOGIN: {
    WINDOW_MS: 15 * 60 * 1000,      // 15분
    MAX_REQUESTS: 10,               // 15분당 최대 10회
    BLOCK_DURATION_MS: 30 * 60 * 1000, // 30분 차단
  },
  API: {
    WINDOW_MS: 60 * 1000,           // 1분
    MAX_REQUESTS: 100,              // 1분당 100회
    BLOCK_DURATION_MS: 60 * 1000,   // 1분 차단
  },
};

// ============================================
// 결제 관련
// ============================================
export const PAYMENT = {
  MAX_AMOUNT: 100000000,            // 최대 금액 (1억원)
  MIN_AMOUNT: 1000,                 // 최소 금액 (1,000원)
  AMOUNT_TOLERANCE_PERCENT: 0,      // 금액 오차 허용 범위 (0 = 정확히 일치)
};

// ============================================
// 페이지네이션 / 조회 제한
// ============================================
export const LIMITS = {
  // 학생 관련
  MAX_STUDENTS_PER_PAGE: 100,
  MAX_BULK_IMPORT_STUDENTS: 100,

  // 수업 관련
  MAX_CLASSES_PER_PAGE: 50,

  // 공지/숙제
  MAX_NOTICES_PER_PAGE: 50,
  MAX_HOMEWORK_PER_PAGE: 50,
  MAX_SUBMISSIONS_PER_PAGE: 100,

  // 출결
  MAX_ATTENDANCE_RECORDS: 1000,

  // 메시지
  MAX_MESSAGES_PER_PAGE: 50,

  // 결제
  MAX_INVOICES_PER_PAGE: 100,
  MAX_PAYMENTS_PER_PAGE: 100,
};

// ============================================
// 입력 검증
// ============================================
export const VALIDATION = {
  // 이름
  MIN_NAME_LENGTH: 1,
  MAX_NAME_LENGTH: 50,

  // 이메일
  MAX_EMAIL_LENGTH: 100,

  // 전화번호
  MIN_PHONE_LENGTH: 10,
  MAX_PHONE_LENGTH: 11,

  // 학원 코드
  MIN_ACADEMY_CODE_LENGTH: 2,
  MAX_ACADEMY_CODE_LENGTH: 10,

  // 공지사항
  MAX_NOTICE_TITLE_LENGTH: 200,
  MAX_NOTICE_CONTENT_LENGTH: 10000,

  // 숙제
  MAX_HOMEWORK_TITLE_LENGTH: 200,
  MAX_HOMEWORK_DESCRIPTION_LENGTH: 5000,

  // 댓글
  MAX_COMMENT_LENGTH: 1000,

  // 메모
  MAX_MEMO_LENGTH: 2000,
};

// ============================================
// 파일 업로드
// ============================================
export const UPLOAD = {
  MAX_FILE_SIZE: 5 * 1024 * 1024,   // 5MB
  ALLOWED_IMAGE_TYPES: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
  ALLOWED_DOCUMENT_TYPES: ['application/pdf'],
};

// ============================================
// 시간/날짜
// ============================================
export const TIME = {
  // 출결
  LATE_THRESHOLD_MINUTES: 10,       // 지각 기준 (분)
  ABSENT_THRESHOLD_MINUTES: 30,     // 결석 기준 (분)

  // 캐시
  CACHE_TTL_SHORT: 60,              // 1분
  CACHE_TTL_MEDIUM: 300,            // 5분
  CACHE_TTL_LONG: 3600,             // 1시간

  // 수업 기본값
  DEFAULT_CLASS_START: '17:00',
  DEFAULT_CLASS_END: '18:00',
};

// ============================================
// 수업/반 관련
// ============================================
export const CLASS = {
  VALID_DAYS: ['월', '화', '수', '목', '금', '토', '일'],
  VALID_GRADES: ['초1', '초2', '초3', '초4', '초5', '초6', '중1', '중2', '중3', '고1', '고2', '고3'],
  DEFAULT_DAYS: ['월', '수', '금'],
  MAX_NAME_LENGTH: 50,
  MAX_MEMO_LENGTH: 500,
};

// ============================================
// AI 크레딧
// ============================================
export const AI_CREDITS = {
  VARIANTS: 5,                      // 변형문제 생성
  LEVEL_TEST: 10,                   // 레벨테스트 생성
  REPORT: 8,                        // 리포트 생성
};

// 하위 호환성을 위한 플랫 export
export const SESSION_EXPIRY_DAYS = AUTH.SESSION_EXPIRY_DAYS;
export const MAX_PAYMENT_AMOUNT = PAYMENT.MAX_AMOUNT;
export const MAX_STUDENTS_PER_PAGE = LIMITS.MAX_STUDENTS_PER_PAGE;
export const MAX_BULK_IMPORT_STUDENTS = LIMITS.MAX_BULK_IMPORT_STUDENTS;

export default {
  AUTH,
  RATE_LIMIT,
  PAYMENT,
  LIMITS,
  VALIDATION,
  UPLOAD,
  TIME,
  CLASS,
  AI_CREDITS,
};
