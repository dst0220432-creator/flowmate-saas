/**
 * 환경 설정 관리
 * Flow Mate - 영어학원 SaaS 플랫폼
 *
 * 개발/테스트/프로덕션 환경별 설정 관리
 */

// 환경 감지
const NODE_ENV = process.env.NODE_ENV || 'development';

/**
 * 환경별 기본 설정
 */
const defaults = {
  development: {
    isProduction: false,
    isDevelopment: true,
    isTest: false,
    logLevel: 'debug',
    showErrorDetails: true,
    smsTestMode: true,
    verificationStorage: 'memory',
    verificationExpires: 300,
    corsOrigins: ['*'],
    baseUrl: 'http://localhost:3000',
  },
  test: {
    isProduction: false,
    isDevelopment: false,
    isTest: true,
    logLevel: 'warn',
    showErrorDetails: true,
    smsTestMode: true,
    verificationStorage: 'memory',
    verificationExpires: 300,
    corsOrigins: ['*'],
    baseUrl: 'http://localhost:3000',
  },
  production: {
    isProduction: true,
    isDevelopment: false,
    isTest: false,
    logLevel: 'info',
    showErrorDetails: false,
    smsTestMode: false,
    verificationStorage: 'firestore',
    verificationExpires: 300,
    corsOrigins: [],
    baseUrl: 'https://flowmate.co.kr',
  },
};

/**
 * 환경 변수에서 설정 로드
 */
function loadConfig() {
  const envDefaults = defaults[NODE_ENV] || defaults.development;

  // CORS 오리진 파싱
  let corsOrigins = envDefaults.corsOrigins;
  if (process.env.CORS_ORIGINS) {
    corsOrigins = process.env.CORS_ORIGINS === '*'
      ? ['*']
      : process.env.CORS_ORIGINS.split(',').map(s => s.trim()).filter(Boolean);
  }

  return {
    // 환경 정보
    env: NODE_ENV,
    ...envDefaults,

    // 서버
    port: parseInt(process.env.PORT || '3000', 10),
    baseUrl: process.env.BASE_URL || envDefaults.baseUrl,

    // CORS
    corsOrigins,

    // 로깅
    logLevel: process.env.LOG_LEVEL || envDefaults.logLevel,
    showErrorDetails: process.env.SHOW_ERROR_DETAILS === 'true' || envDefaults.showErrorDetails,

    // SMS
    smsTestMode: process.env.SMS_TEST_MODE === 'true' || envDefaults.smsTestMode,
    aligo: {
      apiKey: process.env.ALIGO_API_KEY || '',
      userId: process.env.ALIGO_USER_ID || '',
      sender: process.env.ALIGO_SENDER || '',
    },

    // 인증코드
    verificationStorage: process.env.VERIFICATION_STORAGE || envDefaults.verificationStorage,
    verificationExpires: parseInt(process.env.VERIFICATION_EXPIRES || String(envDefaults.verificationExpires), 10),

    // Firebase
    firebase: {
      projectId: process.env.FIREBASE_PROJECT_ID || '',
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL || '',
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n') || '',
    },

    // Gemini AI
    gemini: {
      apiKey: process.env.GOOGLE_API_KEY || '',
      model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    },

    // 결제선생
    paymaster: {
      apiUrl: process.env.PAYMASTER_API_URL || '',
      apiKey: process.env.PAYMASTER_API_KEY || '',
      storeId: process.env.PAYMASTER_STORE_ID || '',
    },
  };
}

// 설정 싱글톤
let _config = null;
let _validationErrors = [];
let _validationWarnings = [];

/**
 * 필수 환경 변수 검증
 */
function validateRequiredEnvVars() {
  const errors = [];
  const warnings = [];

  // Firebase (필수 - 모든 환경)
  const firebaseVars = ['FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY'];
  for (const v of firebaseVars) {
    if (!process.env[v]) {
      errors.push(`[CRITICAL] Missing required env: ${v}`);
    }
  }

  // 프로덕션 필수 변수
  if (NODE_ENV === 'production') {
    // SMS (필수)
    const smsRequired = ['ALIGO_API_KEY', 'ALIGO_USER_ID', 'ALIGO_SENDER'];
    for (const v of smsRequired) {
      if (!process.env[v]) {
        errors.push(`[CRITICAL] Missing production env: ${v} (SMS 기능 불가)`);
      }
    }

    // 결제 웹훅 보안 (필수)
    if (!process.env.PAYSSAM_WEBHOOK_SECRET) {
      errors.push(`[CRITICAL] Missing production env: PAYSSAM_WEBHOOK_SECRET (결제 웹훅 보안 위험)`);
    }

    // CORS 설정 확인
    if (!process.env.CORS_ORIGINS || process.env.CORS_ORIGINS === '*') {
      warnings.push(`[SECURITY] CORS_ORIGINS가 설정되지 않았거나 '*'입니다. 프로덕션에서는 특정 도메인만 허용해야 합니다.`);
    }

    // Rate Limiter 저장소
    if (!process.env.RATE_LIMIT_STORE || process.env.RATE_LIMIT_STORE === 'memory') {
      warnings.push(`[PERFORMANCE] RATE_LIMIT_STORE가 'memory'입니다. 프로덕션에서는 'firestore' 권장`);
    }
  }

  // 권장 변수 (경고만)
  if (!process.env.PAYSSAM_API_KEY) {
    warnings.push(`[WARNING] PAYSSAM_API_KEY가 설정되지 않았습니다 (결제 기능 불가)`);
  }
  if (!process.env.GOOGLE_API_KEY) {
    warnings.push(`[WARNING] GOOGLE_API_KEY가 설정되지 않았습니다 (AI 기능 불가)`);
  }

  return { errors, warnings };
}

/**
 * 기능별 설정 상태 확인
 */
export function getFeatureStatus() {
  return {
    firebase: !!(process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY),
    sms: !!(process.env.ALIGO_API_KEY && process.env.ALIGO_USER_ID && process.env.ALIGO_SENDER),
    payment: !!(process.env.PAYSSAM_API_KEY && process.env.PAYSSAM_PARTNER_ID),
    webhookSecure: !!process.env.PAYSSAM_WEBHOOK_SECRET,
    ai: !!process.env.GOOGLE_API_KEY,
    rateLimitPersistent: process.env.RATE_LIMIT_STORE === 'firestore',
  };
}

/**
 * 설정 가져오기
 */
export function getConfig() {
  if (!_config) {
    _config = loadConfig();
    const validation = validateRequiredEnvVars();
    _validationErrors = validation.errors;
    _validationWarnings = validation.warnings;

    // Critical 에러 출력
    if (_validationErrors.length > 0) {
      console.error('=== Environment Variable ERRORS ===');
      _validationErrors.forEach(e => console.error(`  ${e}`));
      console.error('===================================');
    }

    // 경고 출력
    if (_validationWarnings.length > 0) {
      console.warn('=== Environment Variable Warnings ===');
      _validationWarnings.forEach(w => console.warn(`  ${w}`));
      console.warn('=====================================');
    }
  }
  return _config;
}

/**
 * 환경 변수 검증 에러 가져오기
 */
export function getConfigErrors() {
  return _validationErrors;
}

/**
 * 환경 변수 검증 경고 가져오기
 */
export function getConfigWarnings() {
  return _validationWarnings;
}

/**
 * 필수 환경 변수가 모두 설정되었는지 확인
 */
export function isConfigValid() {
  getConfig(); // 검증 실행
  return _validationErrors.length === 0;
}

/**
 * 설정 리로드 (테스트용)
 */
export function reloadConfig() {
  _config = loadConfig();
  return _config;
}

// 기본 내보내기
export const config = getConfig();

// 편의 함수들
export const isProduction = () => config.isProduction;
export const isDevelopment = () => config.isDevelopment;
export const isTest = () => config.isTest;

export default config;
