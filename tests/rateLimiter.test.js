/**
 * Rate Limiter 테스트
 */
import {
  checkRateLimit,
  resetRateLimit,
  checkSmsRateLimit,
  checkLoginRateLimit,
} from '../api/_core/rateLimiter.js';

describe('Rate Limiter', () => {
  beforeEach(() => {
    // 각 테스트 전 Rate Limit 초기화
    resetRateLimit('test-key', 'api');
    resetRateLimit('test-key', 'sms');
    resetRateLimit('test-key', 'login');
    resetRateLimit('01012345678', 'sms');
    resetRateLimit('test@test.com', 'login');
  });

  describe('checkRateLimit', () => {
    test('첫 요청은 허용', () => {
      const result = checkRateLimit('test-key', 'api');
      expect(result.ok).toBe(true);
      expect(result.blocked).toBe(false);
    });

    test('제한 내 요청은 허용', () => {
      // API는 1분당 100회 허용
      for (let i = 0; i < 50; i++) {
        const result = checkRateLimit('test-key', 'api');
        expect(result.ok).toBe(true);
      }
    });

    test('제한 초과 시 차단', () => {
      // API는 1분당 100회 허용, 101번째부터 차단
      for (let i = 0; i < 100; i++) {
        checkRateLimit('test-key', 'api');
      }
      const result = checkRateLimit('test-key', 'api');
      expect(result.ok).toBe(false);
      expect(result.blocked).toBe(true);
      expect(result.error).toBe('TOO_MANY_REQUESTS');
    });

    test('남은 요청 수 반환', () => {
      const result = checkRateLimit('test-key', 'api');
      expect(result.remaining).toBeDefined();
      expect(typeof result.remaining).toBe('number');
    });
  });

  describe('checkSmsRateLimit', () => {
    test('SMS는 1분당 3회 허용', () => {
      const phone = '01012345678';

      expect(checkSmsRateLimit(phone).ok).toBe(true);
      expect(checkSmsRateLimit(phone).ok).toBe(true);
      expect(checkSmsRateLimit(phone).ok).toBe(true);

      // 4번째 요청은 차단
      const result = checkSmsRateLimit(phone);
      expect(result.ok).toBe(false);
      expect(result.error).toBe('TOO_MANY_REQUESTS');
    });

    test('전화번호 형식 정리', () => {
      // 하이픈 있어도 동일하게 처리
      const result1 = checkSmsRateLimit('010-1234-5678');
      const result2 = checkSmsRateLimit('01012345678');

      // 둘 다 같은 키로 카운트됨
      expect(result1.ok).toBe(true);
      expect(result2.ok).toBe(true);
    });
  });

  describe('checkLoginRateLimit', () => {
    test('로그인은 15분당 10회 허용', () => {
      const loginId = 'test@test.com';

      for (let i = 0; i < 10; i++) {
        expect(checkLoginRateLimit(loginId).ok).toBe(true);
      }

      // 11번째 요청은 차단
      const result = checkLoginRateLimit(loginId);
      expect(result.ok).toBe(false);
    });

    test('대소문자 구분 안함', () => {
      const result1 = checkLoginRateLimit('Test@Test.com');
      const result2 = checkLoginRateLimit('test@test.com');

      // 둘 다 같은 키로 카운트됨
      expect(result1.ok).toBe(true);
      expect(result2.ok).toBe(true);
    });
  });

  describe('resetRateLimit', () => {
    test('Rate Limit 초기화', () => {
      const key = 'reset-test';

      // 제한까지 요청
      for (let i = 0; i < 100; i++) {
        checkRateLimit(key, 'api');
      }
      expect(checkRateLimit(key, 'api').ok).toBe(false);

      // 초기화
      resetRateLimit(key, 'api');

      // 다시 허용됨
      expect(checkRateLimit(key, 'api').ok).toBe(true);
    });
  });
});
