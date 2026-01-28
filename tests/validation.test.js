/**
 * Validation 유틸리티 테스트
 */
import {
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
} from '../api/_core/validation.js';

describe('Validation Utilities', () => {
  describe('sanitizeHtml', () => {
    test('HTML 태그를 이스케이프해야 함', () => {
      expect(sanitizeHtml('<script>alert("xss")</script>')).toBe(
        '&lt;script&gt;alert(&quot;xss&quot;)&lt;&#x2F;script&gt;'
      );
    });

    test('일반 텍스트는 그대로 반환', () => {
      expect(sanitizeHtml('Hello World')).toBe('Hello World');
    });

    test('문자열이 아닌 값은 그대로 반환', () => {
      expect(sanitizeHtml(123)).toBe(123);
      expect(sanitizeHtml(null)).toBe(null);
    });
  });

  describe('isValidPhone', () => {
    test('올바른 전화번호 형식', () => {
      expect(isValidPhone('010-1234-5678')).toBe(true);
      expect(isValidPhone('01012345678')).toBe(true);
      expect(isValidPhone('011-123-4567')).toBe(true);
    });

    test('잘못된 전화번호 형식', () => {
      expect(isValidPhone('02-123-4567')).toBe(false);
      expect(isValidPhone('0101234567')).toBe(false); // 10자리
      expect(isValidPhone('')).toBe(false);
      expect(isValidPhone(null)).toBe(false);
    });
  });

  describe('isValidEmail', () => {
    test('올바른 이메일 형식', () => {
      expect(isValidEmail('test@example.com')).toBe(true);
      expect(isValidEmail('user.name@domain.co.kr')).toBe(true);
    });

    test('잘못된 이메일 형식', () => {
      expect(isValidEmail('invalid')).toBe(false);
      expect(isValidEmail('test@')).toBe(false);
      expect(isValidEmail('@domain.com')).toBe(false);
      expect(isValidEmail('')).toBe(false);
    });
  });

  describe('validatePassword', () => {
    test('강력한 비밀번호', () => {
      const result = validatePassword('Password1!');
      expect(result.ok).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    test('너무 짧은 비밀번호', () => {
      const result = validatePassword('Pass1!');
      expect(result.ok).toBe(false);
      expect(result.errors).toContain('8자 이상이어야 합니다');
    });

    test('숫자 없는 비밀번호', () => {
      const result = validatePassword('Password!');
      expect(result.ok).toBe(false);
      expect(result.errors).toContain('숫자를 포함해야 합니다');
    });

    test('특수문자 없는 비밀번호', () => {
      const result = validatePassword('Password1');
      expect(result.ok).toBe(false);
      expect(result.errors).toContain('특수문자를 포함해야 합니다');
    });

    test('영문 없는 비밀번호', () => {
      const result = validatePassword('12345678!');
      expect(result.ok).toBe(false);
      expect(result.errors).toContain('영문자를 포함해야 합니다');
    });
  });

  describe('isValidName', () => {
    test('올바른 이름', () => {
      expect(isValidName('홍길동')).toBe(true);
      expect(isValidName('John Doe')).toBe(true);
      expect(isValidName('김철수')).toBe(true);
    });

    test('잘못된 이름', () => {
      expect(isValidName('홍길동123')).toBe(false);
      expect(isValidName('')).toBe(false);
      expect(isValidName('a'.repeat(51))).toBe(false);
    });
  });

  describe('isValidAcademyCode', () => {
    test('올바른 학원 코드', () => {
      expect(isValidAcademyCode('SMART')).toBe(true);
      expect(isValidAcademyCode('AB')).toBe(true);
    });

    test('잘못된 학원 코드', () => {
      expect(isValidAcademyCode('smart')).toBe(false); // 소문자
      expect(isValidAcademyCode('A')).toBe(false); // 너무 짧음
      expect(isValidAcademyCode('SMART123')).toBe(false); // 숫자 포함
    });
  });

  describe('isValidVerificationCode', () => {
    test('올바른 인증 코드', () => {
      expect(isValidVerificationCode('123456')).toBe(true);
      expect(isValidVerificationCode('000000')).toBe(true);
    });

    test('잘못된 인증 코드', () => {
      expect(isValidVerificationCode('12345')).toBe(false);
      expect(isValidVerificationCode('1234567')).toBe(false);
      expect(isValidVerificationCode('abcdef')).toBe(false);
    });
  });

  describe('validateRequired', () => {
    test('모든 필수 필드 존재', () => {
      const body = { name: 'John', email: 'john@test.com' };
      const result = validateRequired(body, ['name', 'email']);
      expect(result.ok).toBe(true);
    });

    test('필수 필드 누락', () => {
      const body = { name: 'John' };
      const result = validateRequired(body, ['name', 'email']);
      expect(result.ok).toBe(false);
      expect(result.missing).toContain('email');
    });

    test('빈 문자열은 누락으로 처리', () => {
      const body = { name: '', email: 'test@test.com' };
      const result = validateRequired(body, ['name', 'email']);
      expect(result.ok).toBe(false);
      expect(result.missing).toContain('name');
    });
  });

  describe('truncate', () => {
    test('긴 문자열 자르기', () => {
      const long = 'a'.repeat(2000);
      expect(truncate(long, 100).length).toBe(100);
    });

    test('짧은 문자열은 그대로', () => {
      expect(truncate('short', 100)).toBe('short');
    });
  });

  describe('sanitizeObject', () => {
    test('객체 내 모든 문자열 새니타이즈', () => {
      const obj = {
        name: '<script>alert(1)</script>',
        age: 25,
        nested: {
          value: '<b>test</b>',
        },
      };
      const result = sanitizeObject(obj);
      expect(result.name).not.toContain('<script>');
      expect(result.age).toBe(25);
      expect(result.nested.value).not.toContain('<b>');
    });
  });
});
