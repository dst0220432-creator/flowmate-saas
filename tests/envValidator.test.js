/**
 * 환경변수 검증 테스트
 */
import { validateEnv } from '../api/_core/envValidator.js';

describe('Environment Validator', () => {
  // 원본 환경변수 백업
  const originalEnv = { ...process.env };

  afterEach(() => {
    // 테스트 후 환경변수 복원
    process.env = { ...originalEnv };
  });

  describe('validateEnv', () => {
    test('필수 환경변수가 있으면 valid', () => {
      process.env.FIREBASE_PROJECT_ID = 'test-project';
      process.env.FIREBASE_CLIENT_EMAIL = 'test@test.iam.gserviceaccount.com';
      process.env.FIREBASE_PRIVATE_KEY = '-----BEGIN PRIVATE KEY-----\ntest\n-----END PRIVATE KEY-----';

      const result = validateEnv();
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    test('필수 환경변수 누락 시 에러', () => {
      delete process.env.FIREBASE_PROJECT_ID;
      delete process.env.FIREBASE_CLIENT_EMAIL;
      delete process.env.FIREBASE_PRIVATE_KEY;

      const result = validateEnv();
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    test('프로덕션에서 CORS 와일드카드 경고', () => {
      process.env.NODE_ENV = 'production';
      process.env.CORS_ORIGINS = '*';
      process.env.FIREBASE_PROJECT_ID = 'test';
      process.env.FIREBASE_CLIENT_EMAIL = 'test@test.com';
      process.env.FIREBASE_PRIVATE_KEY = 'long-enough-key-value';

      const result = validateEnv();
      expect(result.warnings.some(w => w.includes('CORS'))).toBe(true);
    });

    test('민감한 값이 너무 짧으면 경고', () => {
      process.env.FIREBASE_PROJECT_ID = 'test';
      process.env.FIREBASE_CLIENT_EMAIL = 'test@test.com';
      process.env.FIREBASE_PRIVATE_KEY = 'short'; // 너무 짧음

      const result = validateEnv();
      expect(result.warnings.some(w => w.includes('FIREBASE_PRIVATE_KEY'))).toBe(true);
    });
  });
});
