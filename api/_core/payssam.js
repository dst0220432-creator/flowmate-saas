/**
 * 결제선생 (PaySSAM) API 클라이언트
 * https://payssam.kr/
 *
 * 파트너 계약 후 발급받은 API 키로 연동
 *
 * 환경 변수:
 * - PAYSSAM_API_URL: API 베이스 URL (기본: https://api.payssam.kr)
 * - PAYSSAM_API_KEY: API 인증 키
 * - PAYSSAM_PARTNER_ID: 파트너 ID
 * - PAYSSAM_STORE_ID: 사업장 ID (하위사업장이 없는 경우)
 * - PAYSSAM_WEBHOOK_SECRET: 웹훅 검증용 시크릿
 */
import crypto from 'crypto';
import { logError, logWarn, logDebug } from './logger.js';

const NODE_ENV = process.env.NODE_ENV || 'development';
const PAYSSAM_API_URL = process.env.PAYSSAM_API_URL || 'https://api.payssam.kr';
const PAYSSAM_API_KEY = process.env.PAYSSAM_API_KEY;
const PAYSSAM_PARTNER_ID = process.env.PAYSSAM_PARTNER_ID;
const PAYSSAM_STORE_ID = process.env.PAYSSAM_STORE_ID;
const PAYSSAM_WEBHOOK_SECRET = process.env.PAYSSAM_WEBHOOK_SECRET;

/**
 * 결제선생 API 설정 여부 확인
 */
export function isPayssamConfigured() {
  return !!(PAYSSAM_API_KEY && PAYSSAM_PARTNER_ID);
}

/**
 * 결제선생 API 요청
 */
async function payssamRequest(endpoint, method = 'GET', body = null) {
  if (!isPayssamConfigured()) {
    throw new Error('결제선생 API가 설정되지 않았습니다');
  }

  const url = `${PAYSSAM_API_URL}${endpoint}`;
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${PAYSSAM_API_KEY}`,
    'X-Partner-Id': PAYSSAM_PARTNER_ID,
  };

  if (PAYSSAM_STORE_ID) {
    headers['X-Store-Id'] = PAYSSAM_STORE_ID;
  }

  const options = {
    method,
    headers,
  };

  if (body && method !== 'GET') {
    options.body = JSON.stringify(body);
  }

  try {
    const response = await fetch(url, options);
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || `API 오류: ${response.status}`);
    }

    return data;
  } catch (error) {
    logError('PaySSAM API error', error, { endpoint, method });
    throw error;
  }
}

/**
 * 청구서 생성 및 발송
 *
 * @param {Object} params
 * @param {string} params.storeId - 사업장 ID (학원 ID)
 * @param {string} params.customerName - 고객명 (학생/학부모명)
 * @param {string} params.customerPhone - 고객 전화번호
 * @param {number} params.amount - 결제 금액
 * @param {string} params.productName - 상품명 (예: "2025년 1월 수강료")
 * @param {string} params.orderId - 주문 ID (invoice ID)
 * @param {string} params.dueDate - 납부 기한 (YYYY-MM-DD)
 * @param {string} params.memo - 메모
 * @param {boolean} params.sendSms - SMS 발송 여부
 * @param {boolean} params.sendKakao - 카카오톡 발송 여부
 * @returns {Object} 생성된 청구서 정보
 */
export async function createInvoice({
  storeId,
  customerName,
  customerPhone,
  amount,
  productName,
  orderId,
  dueDate,
  memo,
  sendSms = true,
  sendKakao = true,
}) {
  // 실제 API 명세에 맞게 수정 필요
  const payload = {
    store_id: storeId || PAYSSAM_STORE_ID,
    customer: {
      name: customerName,
      phone: customerPhone.replace(/-/g, ''),
    },
    order: {
      order_id: orderId,
      product_name: productName,
      amount: Math.round(amount),
      due_date: dueDate,
      memo: memo || '',
    },
    notification: {
      sms: sendSms,
      kakao: sendKakao,
    },
  };

  const result = await payssamRequest('/v1/invoices', 'POST', payload);

  return {
    invoiceId: result.invoice_id || result.id,
    paymentUrl: result.payment_url,
    shortUrl: result.short_url,
    status: result.status,
    createdAt: result.created_at,
  };
}

/**
 * 청구서 상태 조회
 *
 * @param {string} invoiceId - 결제선생 청구서 ID
 * @returns {Object} 청구서 상태
 */
export async function getInvoiceStatus(invoiceId) {
  const result = await payssamRequest(`/v1/invoices/${invoiceId}`, 'GET');

  return {
    invoiceId: result.invoice_id || result.id,
    orderId: result.order_id,
    status: result.status, // pending, paid, cancelled, expired
    amount: result.amount,
    paidAmount: result.paid_amount,
    paidAt: result.paid_at,
    paymentMethod: result.payment_method,
    customerName: result.customer_name,
    customerPhone: result.customer_phone,
  };
}

/**
 * 청구서 취소
 *
 * @param {string} invoiceId - 결제선생 청구서 ID
 * @param {string} reason - 취소 사유
 * @returns {Object} 취소 결과
 */
export async function cancelInvoice(invoiceId, reason = '') {
  const result = await payssamRequest(`/v1/invoices/${invoiceId}/cancel`, 'POST', {
    reason,
  });

  return {
    invoiceId: result.invoice_id || result.id,
    status: result.status,
    cancelledAt: result.cancelled_at,
  };
}

/**
 * 청구서 재발송 (SMS/카카오톡)
 *
 * @param {string} invoiceId - 결제선생 청구서 ID
 * @param {Object} options - 발송 옵션
 * @returns {Object} 발송 결과
 */
export async function resendInvoice(invoiceId, { sendSms = true, sendKakao = false } = {}) {
  const result = await payssamRequest(`/v1/invoices/${invoiceId}/resend`, 'POST', {
    sms: sendSms,
    kakao: sendKakao,
  });

  return {
    invoiceId: result.invoice_id || result.id,
    sentAt: result.sent_at,
    channels: result.channels,
  };
}

/**
 * 환불 요청
 *
 * @param {string} invoiceId - 결제선생 청구서 ID
 * @param {number} amount - 환불 금액 (부분 환불 가능)
 * @param {string} reason - 환불 사유
 * @returns {Object} 환불 결과
 */
export async function refundPayment(invoiceId, amount, reason = '') {
  const result = await payssamRequest(`/v1/invoices/${invoiceId}/refund`, 'POST', {
    amount: Math.round(amount),
    reason,
  });

  return {
    refundId: result.refund_id,
    invoiceId: result.invoice_id || result.id,
    refundAmount: result.refund_amount,
    status: result.status,
    refundedAt: result.refunded_at,
  };
}

/**
 * 웹훅 서명 검증 (HMAC-SHA256)
 *
 * @param {string} signature - 웹훅 헤더의 서명
 * @param {string} payload - 웹훅 바디 (JSON 문자열)
 * @returns {boolean} 검증 결과
 */
export function verifyWebhookSignature(signature, payload) {
  // 프로덕션에서 시크릿 미설정 시 거부
  if (!PAYSSAM_WEBHOOK_SECRET) {
    if (NODE_ENV === 'production') {
      logError('PAYSSAM_WEBHOOK_SECRET이 프로덕션에서 설정되지 않았습니다');
      return false;
    }
    logWarn('PAYSSAM_WEBHOOK_SECRET이 설정되지 않았습니다 (개발 모드에서 우회)');
    return true;
  }

  // 서명이 없으면 거부
  if (!signature) {
    logWarn('웹훅 서명이 없습니다');
    return false;
  }

  // HMAC-SHA256 서명 생성
  const expectedSignature = crypto
    .createHmac('sha256', PAYSSAM_WEBHOOK_SECRET)
    .update(payload)
    .digest('hex');

  // sha256= 접두사 처리
  const cleanSignature = signature.startsWith('sha256=')
    ? signature.slice(7)
    : signature;

  // Constant-time 비교 (타이밍 공격 방지)
  try {
    const sigBuffer = Buffer.from(cleanSignature, 'hex');
    const expectedBuffer = Buffer.from(expectedSignature, 'hex');

    if (sigBuffer.length !== expectedBuffer.length) {
      return false;
    }

    return crypto.timingSafeEqual(sigBuffer, expectedBuffer);
  } catch (error) {
    logError('웹훅 서명 검증 오류', error);
    return false;
  }
}

/**
 * 웹훅 이벤트 타입
 */
export const WebhookEventType = {
  PAYMENT_COMPLETED: 'payment.completed',
  PAYMENT_FAILED: 'payment.failed',
  PAYMENT_CANCELLED: 'payment.cancelled',
  REFUND_COMPLETED: 'refund.completed',
  INVOICE_EXPIRED: 'invoice.expired',
};

/**
 * 결제 상태 매핑 (결제선생 -> 내부)
 */
export function mapPaymentStatus(payssamStatus) {
  const statusMap = {
    'pending': 'pending',
    'paid': 'paid',
    'completed': 'paid',
    'cancelled': 'cancelled',
    'expired': 'overdue',
    'failed': 'failed',
    'refunded': 'refunded',
  };
  return statusMap[payssamStatus] || 'pending';
}

/**
 * 테스트 모드 (실제 API 없이 개발용)
 */
export const testMode = {
  enabled: process.env.PAYSSAM_TEST_MODE === 'true',

  /**
   * 테스트용 청구서 생성
   */
  createInvoice(params) {
    const invoiceId = `TEST_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return {
      invoiceId,
      paymentUrl: `https://pay.payssam.kr/test/${invoiceId}`,
      shortUrl: `https://psm.kr/test/${invoiceId.slice(-8)}`,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
  },

  /**
   * 테스트용 상태 조회
   */
  getInvoiceStatus(invoiceId) {
    return {
      invoiceId,
      orderId: 'test_order',
      status: 'pending',
      amount: 100000,
      paidAmount: 0,
      paidAt: null,
      paymentMethod: null,
      customerName: '테스트 고객',
      customerPhone: '01012345678',
    };
  },
};

/**
 * API 호출 래퍼 (테스트 모드 지원)
 */
export async function createPaymentInvoice(params) {
  if (testMode.enabled || !isPayssamConfigured()) {
    logDebug('[PaySSAM 테스트 모드] 청구서 생성', { params });
    return testMode.createInvoice(params);
  }
  return createInvoice(params);
}

export async function getPaymentStatus(invoiceId) {
  if (testMode.enabled || !isPayssamConfigured()) {
    logDebug('[PaySSAM 테스트 모드] 상태 조회', { invoiceId });
    return testMode.getInvoiceStatus(invoiceId);
  }
  return getInvoiceStatus(invoiceId);
}
