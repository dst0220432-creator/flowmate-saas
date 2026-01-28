/**
 * 환경변수 검증 유틸리티
 * 서버 시작 시 필수 환경변수 확인
 */

// 필수 환경변수 정의
const REQUIRED_ENV = {
  // Firebase Admin SDK
  FIREBASE_PROJECT_ID: {
    required: true,
    description: 'Firebase 프로젝트 ID',
  },
  FIREBASE_CLIENT_EMAIL: {
    required: true,
    description: 'Firebase 서비스 계정 이메일',
  },
  FIREBASE_PRIVATE_KEY: {
    required: true,
    description: 'Firebase 서비스 계정 비공개 키',
    sensitive: true,
  },

  // 선택적 환경변수
  NODE_ENV: {
    required: false,
    default: 'development',
    description: '실행 환경 (development/production)',
  },
  PORT: {
    required: false,
    default: '3000',
    description: '서버 포트',
  },
  CORS_ORIGINS: {
    required: false,
    default: '*',
    description: '허용할 CORS 도메인 (쉼표 구분)',
  },

  // SMS (알리고)
  ALIGO_API_KEY: {
    required: false,
    description: '알리고 SMS API 키',
    sensitive: true,
  },
  ALIGO_USER_ID: {
    required: false,
    description: '알리고 사용자 ID',
  },
  ALIGO_SENDER: {
    required: false,
    description: '알리고 발신번호',
  },

  // 결제 (페이썸)
  PAYSSAM_API_URL: {
    required: false,
    description: '페이썸 API URL',
  },
  PAYSSAM_API_KEY: {
    required: false,
    description: '페이썸 API 키',
    sensitive: true,
  },

  // AI (Google Gemini)
  GOOGLE_API_KEY: {
    required: false,
    description: 'Google AI API 키',
    sensitive: true,
  },
};

/**
 * 환경변수 검증
 * @returns {{ valid: boolean, errors: string[], warnings: string[] }}
 */
export function validateEnv() {
  const errors = [];
  const warnings = [];
  const isProduction = process.env.NODE_ENV === 'production';

  for (const [key, config] of Object.entries(REQUIRED_ENV)) {
    const value = process.env[key];

    // 필수 환경변수 체크
    if (config.required && !value) {
      errors.push(`[필수] ${key}: ${config.description}`);
      continue;
    }

    // 프로덕션에서 권장 환경변수 체크
    if (isProduction && !value && !config.default) {
      warnings.push(`[권장] ${key}: ${config.description}`);
    }

    // 민감한 값이 너무 짧은 경우 경고
    if (config.sensitive && value && value.length < 10) {
      warnings.push(`[보안] ${key}: 값이 너무 짧습니다. 올바른 값인지 확인하세요.`);
    }
  }

  // 프로덕션 전용 검증
  if (isProduction) {
    // CORS 와일드카드 경고
    if (process.env.CORS_ORIGINS === '*') {
      warnings.push('[보안] CORS_ORIGINS가 *로 설정되어 있습니다. 프로덕션에서는 특정 도메인만 허용하세요.');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * 환경변수 검증 및 로그 출력
 */
export function checkEnvAndLog() {
  const result = validateEnv();

  console.log('');
  console.log('=== 환경변수 검증 ===');

  if (result.errors.length > 0) {
    console.error('오류:');
    result.errors.forEach((err) => console.error(`  - ${err}`));
  }

  if (result.warnings.length > 0) {
    console.warn('경고:');
    result.warnings.forEach((warn) => console.warn(`  - ${warn}`));
  }

  if (result.valid && result.warnings.length === 0) {
    console.log('모든 환경변수가 올바르게 설정되었습니다.');
  }

  console.log('=====================');
  console.log('');

  return result;
}

/**
 * 필수 환경변수 누락 시 프로세스 종료
 */
export function requireEnv() {
  const result = validateEnv();

  if (!result.valid) {
    console.error('');
    console.error('=== 필수 환경변수 누락 ===');
    result.errors.forEach((err) => console.error(`  - ${err}`));
    console.error('');
    console.error('서버를 시작할 수 없습니다. .env 파일을 확인하세요.');
    console.error('===========================');
    process.exit(1);
  }

  return result;
}

export default {
  validate: validateEnv,
  check: checkEnvAndLog,
  require: requireEnv,
};
