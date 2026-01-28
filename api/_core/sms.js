/**
 * SMS 유틸리티 (알리고 API)
 * Flow Mate - 영어학원 SaaS 플랫폼
 *
 * 환경별 동작:
 * - development: 콘솔 출력 (SMS_TEST_MODE=true)
 * - production: 실제 SMS 발송
 */
import { db, FieldValue, collections } from './firebase.js';
import { getConfig } from './config.js';
import { logInfo, logDebug, logError } from './logger.js';

const ALIGO_API_URL = 'https://apis.aligo.in';

/**
 * SMS 발송
 */
export async function sendSMS(receiver, message, options = {}) {
  const config = getConfig();
  const { aligo, smsTestMode, isDevelopment } = config;

  const apiKey = aligo.apiKey;
  const userId = aligo.userId;
  const sender = options.sender || aligo.sender;
  const title = options.title || '';

  // 테스트 모드 또는 API 키가 없으면 로그만 출력
  if (smsTestMode || !apiKey || !userId || !sender) {
    logDebug(`SMS 발송 - ${smsTestMode ? '테스트 모드' : '개발 모드'}`, {
      receiver: receiver.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2'), // 중간 4자리 마스킹
      messageLength: message.length,
      actualSend: false,
    });
    return { ok: true, devMode: true, testMode: smsTestMode };
  }

  const formData = new URLSearchParams();
  formData.append('key', apiKey);
  formData.append('user_id', userId);
  formData.append('sender', sender.replace(/[^0-9]/g, ''));
  formData.append('receiver', receiver.replace(/[^0-9]/g, ''));
  formData.append('msg', message);
  if (title) formData.append('title', title);
  // 프로덕션에서만 실제 발송, 그 외에는 테스트 모드
  formData.append('testmode_yn', config.isProduction ? 'N' : 'Y');

  try {
    const response = await fetch(`${ALIGO_API_URL}/send/`, {
      method: 'POST',
      body: formData,
    });

    const result = await response.json();

    // 로깅
    logDebug('SMS 발송 결과', {
      receiver: receiver.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2'),
      resultCode: result.result_code,
      msgId: result.msg_id,
    });

    return {
      ok: result.result_code === '1',
      msgId: result.msg_id,
      error: result.result_code !== '1' ? result.message : null,
      devMode: false,
    };
  } catch (error) {
    logError('SMS 발송 오류', error, { receiver: receiver.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') });
    return { ok: false, error: error.message, devMode: false };
  }
}

/**
 * 인증번호 생성 (6자리)
 */
export function generateVerifyCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

/**
 * SMS 인증번호 발송 및 저장
 */
export async function sendVerificationSMS(phone, purpose = 'register') {
  const code = generateVerifyCode();
  const phoneClean = phone.replace(/[^0-9]/g, '');

  // 인증번호 저장 (5분 유효)
  const verifyRef = db.collection('sms_verifications').doc(`${phoneClean}_${purpose}`);
  await verifyRef.set({
    phone: phoneClean,
    code,
    purpose,
    verified: false,
    attempts: 0,
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: new Date(Date.now() + 5 * 60 * 1000), // 5분 후
  });

  // SMS 발송
  const message = `[Flow Mate] 인증번호: ${code}\n5분 내에 입력해주세요.`;
  const result = await sendSMS(phone, message);

  return { ok: result.ok, error: result.error };
}

/**
 * SMS 인증번호 확인
 */
export async function verifyCode(phone, code, purpose = 'register') {
  const phoneClean = phone.replace(/[^0-9]/g, '');
  const verifyRef = db.collection('sms_verifications').doc(`${phoneClean}_${purpose}`);
  const verifyDoc = await verifyRef.get();

  if (!verifyDoc.exists) {
    return { ok: false, error: 'NOT_FOUND' };
  }

  const data = verifyDoc.data();

  // 만료 확인
  if (data.expiresAt.toDate() < new Date()) {
    await verifyRef.delete();
    return { ok: false, error: 'EXPIRED' };
  }

  // 시도 횟수 확인 (최대 5회)
  if (data.attempts >= 5) {
    return { ok: false, error: 'TOO_MANY_ATTEMPTS' };
  }

  // 코드 확인
  if (data.code !== code) {
    await verifyRef.update({ attempts: FieldValue.increment(1) });
    return { ok: false, error: 'INVALID_CODE' };
  }

  // 인증 성공
  await verifyRef.update({ verified: true });

  return { ok: true };
}

/**
 * 인증 완료 여부 확인
 */
export async function isPhoneVerified(phone, purpose = 'register') {
  const phoneClean = phone.replace(/[^0-9]/g, '');
  const verifyRef = db.collection('sms_verifications').doc(`${phoneClean}_${purpose}`);
  const verifyDoc = await verifyRef.get();

  if (!verifyDoc.exists) return false;

  const data = verifyDoc.data();
  return data.verified === true && data.expiresAt.toDate() > new Date();
}

/**
 * 템플릿 변수 치환
 */
function replaceTemplateVars(template, vars) {
  let result = template;
  for (const [key, value] of Object.entries(vars)) {
    result = result.replace(new RegExp(`\\{${key}\\}`, 'g'), value);
  }
  return result;
}

/**
 * 학원 SMS 템플릿 가져오기
 */
async function getAcademyTemplate(academyId, templateType) {
  if (!academyId) return null;
  try {
    const academyDoc = await collections.academies().doc(academyId).get();
    if (academyDoc.exists) {
      const templates = academyDoc.data().smsTemplates || {};
      return templates[templateType] || null;
    }
  } catch (error) {
    logError('SMS 템플릿 조회 오류', error, { academyId, templateType });
  }
  return null;
}

/**
 * 출결 알림 SMS
 */
export async function sendAttendanceSMS(phone, studentName, status, time, academyName, options = {}) {
  const { academyId, className } = options;

  const statusText = {
    present: '등원',
    late: '지각 등원',
    leave: '하원',
    absent: '결석',
  };

  // 커스텀 템플릿 확인
  let message;
  const templateType = status === 'late' ? 'late' : status === 'absent' ? 'absent' : 'attendance';
  const template = await getAcademyTemplate(academyId, templateType);

  if (template) {
    message = replaceTemplateVars(template, {
      학원명: academyName,
      학생명: studentName,
      시간: time,
      반명: className || '',
    });
  } else {
    message = `[${academyName}] ${studentName} 학생이 ${time}에 ${statusText[status] || status}했습니다.`;
  }

  return sendSMS(phone, message);
}

/**
 * 결제 알림 SMS
 */
export async function sendPaymentSMS(phone, studentName, amount, dueDate, paymentUrl, options = {}) {
  const { academyId, academyName = 'Flow Mate', month } = options;

  // 커스텀 템플릿 확인
  let message;
  const template = await getAcademyTemplate(academyId, 'invoice');

  if (template) {
    message = replaceTemplateVars(template, {
      학원명: academyName,
      학생명: studentName,
      월: month || '',
      금액: amount.toLocaleString(),
      납부일: dueDate,
      결제링크: paymentUrl,
    });
  } else {
    message = `[${academyName}] ${studentName} 학생 수강료 안내\n금액: ${amount.toLocaleString()}원\n납부기한: ${dueDate}\n결제: ${paymentUrl}`;
  }

  return sendSMS(phone, message);
}

/**
 * 미납 독촉 SMS
 */
export async function sendReminderSMS(phone, studentName, amount, paymentUrl, options = {}) {
  const { academyId, academyName = 'Flow Mate' } = options;

  // 커스텀 템플릿 확인
  let message;
  const template = await getAcademyTemplate(academyId, 'reminder');

  if (template) {
    message = replaceTemplateVars(template, {
      학원명: academyName,
      학생명: studentName,
      금액: amount.toLocaleString(),
      결제링크: paymentUrl,
    });
  } else {
    message = `[${academyName}] ${studentName} 학생 수강료 미납 안내\n금액: ${amount.toLocaleString()}원\n납부기한이 지났습니다. 빠른 결제 부탁드립니다.\n결제: ${paymentUrl}`;
  }

  return sendSMS(phone, message);
}

/**
 * 결제 완료 SMS
 */
export async function sendPaymentCompleteSMS(phone, studentName, amount, options = {}) {
  const { academyId, academyName = 'Flow Mate', month } = options;

  // 커스텀 템플릿 확인
  let message;
  const template = await getAcademyTemplate(academyId, 'paymentComplete');

  if (template) {
    message = replaceTemplateVars(template, {
      학원명: academyName,
      학생명: studentName,
      월: month || '',
      금액: amount.toLocaleString(),
    });
  } else {
    message = `[${academyName}] ${studentName} 학생 ${month ? month + '월 ' : ''}수강료 ${amount.toLocaleString()}원이 결제 완료되었습니다. 감사합니다.`;
  }

  return sendSMS(phone, message);
}

/**
 * 계정 생성 알림 SMS
 */
export async function sendAccountCreatedSMS(phone, localId, tempPassword, academyName) {
  const message = `[${academyName}] Flow Mate 계정이 생성되었습니다.\n아이디: ${localId}\n임시 비밀번호: ${tempPassword}\n로그인 후 비밀번호를 변경해주세요.`;
  return sendSMS(phone, message);
}
