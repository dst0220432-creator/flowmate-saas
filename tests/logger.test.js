/**
 * Logger 유틸리티 테스트
 */
import {
  logError,
  logWarn,
  logInfo,
  logDebug,
  logSecurity,
} from '../api/_core/logger.js';

describe('Logger Utilities', () => {
  describe('logError', () => {
    test('에러 로그 출력', () => {
      const result = logError('Test error', new Error('Test'));

      expect(result.level).toBe('error');
      expect(result.message).toBe('Test error');
      expect(result.errorName).toBe('Error');
      expect(result.errorMessage).toBe('Test');
    });

    test('메타데이터 포함', () => {
      const result = logError('Error with meta', null, { userId: '123' });

      expect(result.userId).toBe('123');
    });
  });

  describe('logWarn', () => {
    test('경고 로그 출력', () => {
      const result = logWarn('Test warning');

      expect(result.level).toBe('warn');
      expect(result.message).toBe('Test warning');
    });
  });

  describe('logInfo', () => {
    test('정보 로그 출력', () => {
      const result = logInfo('Test info', { action: 'test' });

      expect(result.level).toBe('info');
      expect(result.action).toBe('test');
    });
  });

  describe('logDebug', () => {
    test('디버그 로그 구조', () => {
      // 기본 로그 레벨이 info이면 debug는 출력 안됨
      const result = logDebug('Debug message');

      // 로그 레벨에 따라 undefined일 수 있음
      if (result) {
        expect(result.level).toBe('debug');
      } else {
        expect(result).toBeUndefined();
      }
    });
  });

  describe('logSecurity', () => {
    test('보안 이벤트 로그', () => {
      const result = logSecurity('Failed login attempt', {
        ip: '192.168.1.1',
        loginId: 'test@test.com',
      });

      expect(result.level).toBe('warn');
      expect(result.category).toBe('security');
      expect(result.ip).toBe('192.168.1.1');
    });
  });

  describe('Log Entry Structure', () => {
    test('타임스탬프 포함', () => {
      const result = logInfo('Timestamp test');

      expect(result.timestamp).toBeDefined();
      expect(new Date(result.timestamp)).toBeInstanceOf(Date);
    });
  });
});
