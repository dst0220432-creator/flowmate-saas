/** @type {import('jest').Config} */
export default {
  // ESM 지원
  transform: {},
  testEnvironment: 'node',

  // 테스트 파일 패턴
  testMatch: [
    '**/tests/**/*.test.js',
    '**/*.test.js',
  ],

  // node_modules 제외
  testPathIgnorePatterns: [
    '/node_modules/',
  ],

  // 커버리지 설정
  collectCoverageFrom: [
    'api/**/*.js',
    'routes/**/*.js',
    '!api/**/*.test.js',
    '!**/node_modules/**',
  ],

  // 커버리지 리포터
  coverageReporters: ['text', 'lcov', 'html'],

  // 커버리지 임계값
  coverageThreshold: {
    global: {
      branches: 50,
      functions: 50,
      lines: 50,
      statements: 50,
    },
  },

  // 모듈 경로 별칭
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },

  // 테스트 타임아웃 (10초)
  testTimeout: 10000,

  // 상세 출력
  verbose: true,
};
