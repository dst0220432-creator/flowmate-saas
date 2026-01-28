/**
 * 결제 요청 API
 * /api/payment/request
 *
 * POST: 청구서에 대한 결제 요청 생성
 *
 * 흐름:
 * 1. 청구서(invoice) ID로 청구 정보 조회
 * 2. 결제선생 API로 결제 링크 생성
 * 3. SMS/카카오톡으로 결제 링크 발송
 * 4. 청구서 상태를 'sent'로 업데이트
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
import {
  createPaymentInvoice,
  isPayssamConfigured,
  mapPaymentStatus,
} from '../_core/payssam.js';
import { logError, logAudit } from '../_core/logger.js';
import { validatePaymentAmount } from '../_core/validation.js';
import { PAYMENT } from '../_core/constants.js';
import { checkRateLimitByIPAsync } from '../_core/rateLimiter.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  if (!isFirebaseInitialized()) {
    return res.status(500).json({
      ok: false,
      error: 'SERVER_CONFIG_ERROR',
      message: '서버 설정 오류입니다',
    });
  }

  // Rate Limiting (결제 요청은 금전적 영향이 있으므로 제한)
  const rateLimitCheck = await checkRateLimitByIPAsync(req, 'api');
  if (!rateLimitCheck.ok) {
    return res.status(429).json({
      ok: false,
      error: rateLimitCheck.error,
      message: '결제 요청이 너무 많습니다. 잠시 후 다시 시도해주세요.',
      retryAfter: Math.ceil((rateLimitCheck.resetAt - Date.now()) / 1000),
    });
  }

  // 인증 확인
  const authResult = await verifyToken(req);
  if (!authResult.ok) {
    return res.status(401).json({
      ok: false,
      error: authResult.error,
      message: '인증이 필요합니다',
    });
  }

  const user = authResult.user;

  try {
    const {
      invoiceId,
      academyId,
      sendSms = true,
      sendKakao = false,
    } = req.body;

    if (!invoiceId || !academyId) {
      return res.status(400).json({
        ok: false,
        error: 'MISSING_PARAMS',
        message: 'invoiceId와 academyId가 필요합니다',
      });
    }

    // 권한 확인 (학원 관리자, 슈퍼관리자, 또는 본인 청구서인 학부모)
    const isAdmin = user.type === UserType.ACADEMY_ADMIN || user.type === UserType.SUPERADMIN;
    const isParent = user.type === UserType.PARENT;

    if (!isAdmin && !isParent) {
      return res.status(403).json({
        ok: false,
        error: 'FORBIDDEN',
        message: '권한이 없습니다',
      });
    }

    // 청구서 조회
    const invoiceRef = collections.invoices(academyId).doc(invoiceId);
    const invoiceDoc = await invoiceRef.get();

    if (!invoiceDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'INVOICE_NOT_FOUND',
        message: '청구서를 찾을 수 없습니다',
      });
    }

    const invoice = invoiceDoc.data();

    // 학부모인 경우 본인 청구서인지 확인
    if (isParent) {
      const parentDoc = await collections.parents().doc(user.parentId).get();
      if (!parentDoc.exists || parentDoc.data().phone1 !== invoice.parentPhone) {
        return res.status(403).json({
          ok: false,
          error: 'NOT_YOUR_INVOICE',
          message: '본인의 청구서가 아닙니다',
        });
      }
    }

    // 이미 결제 완료된 청구서인지 확인
    if (invoice.status === 'paid') {
      return res.status(400).json({
        ok: false,
        error: 'ALREADY_PAID',
        message: '이미 결제 완료된 청구서입니다',
      });
    }

    // 취소된 청구서인지 확인
    if (invoice.status === 'cancelled') {
      return res.status(400).json({
        ok: false,
        error: 'INVOICE_CANCELLED',
        message: '취소된 청구서입니다',
      });
    }

    // 학원 정보 조회 (사업장 ID 등)
    const academyDoc = await collections.academies().doc(academyId).get();
    if (!academyDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'ACADEMY_NOT_FOUND',
        message: '학원을 찾을 수 없습니다',
      });
    }

    const academy = academyDoc.data();

    // 금액 검증
    const amountValidation = validatePaymentAmount(
      invoice.totalAmount,
      invoice.totalAmount,
      PAYMENT.AMOUNT_TOLERANCE_PERCENT
    );

    if (!amountValidation.ok) {
      return res.status(400).json({
        ok: false,
        error: amountValidation.error,
        message: '유효하지 않은 금액입니다',
      });
    }

    // 최소/최대 금액 검증
    if (invoice.totalAmount < PAYMENT.MIN_AMOUNT) {
      return res.status(400).json({
        ok: false,
        error: 'AMOUNT_TOO_SMALL',
        message: `최소 결제 금액은 ${PAYMENT.MIN_AMOUNT.toLocaleString()}원입니다`,
      });
    }

    if (invoice.totalAmount > PAYMENT.MAX_AMOUNT) {
      return res.status(400).json({
        ok: false,
        error: 'AMOUNT_TOO_LARGE',
        message: `최대 결제 금액은 ${PAYMENT.MAX_AMOUNT.toLocaleString()}원입니다`,
      });
    }

    // 상품명 생성
    const monthLabel = invoice.month ? `${invoice.month.replace('-', '년 ')}월` : '';
    const productName = `${academy.name} ${monthLabel} 수강료`;

    // 납부 기한 설정 (청구서에 있으면 사용, 없으면 7일 후)
    let dueDate = invoice.dueDate;
    if (!dueDate) {
      const due = new Date();
      due.setDate(due.getDate() + 7);
      dueDate = due.toISOString().split('T')[0];
    } else if (dueDate.toDate) {
      dueDate = dueDate.toDate().toISOString().split('T')[0];
    } else if (typeof dueDate === 'string' && dueDate.includes('T')) {
      dueDate = dueDate.split('T')[0];
    }

    // 결제선생 청구서 생성
    const payssamResult = await createPaymentInvoice({
      storeId: academy.payssamStoreId || academyId,
      customerName: invoice.studentName || invoice.parentPhone,
      customerPhone: invoice.parentPhone,
      amount: invoice.totalAmount,
      productName,
      orderId: invoiceId,
      dueDate,
      memo: invoice.memo || '',
      sendSms,
      sendKakao,
    });

    // 청구서 상태 업데이트
    await invoiceRef.update({
      status: 'sent',
      payssamInvoiceId: payssamResult.invoiceId,
      paymentUrl: payssamResult.paymentUrl,
      shortUrl: payssamResult.shortUrl,
      sentAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    // 결제 요청 기록 저장
    await collections.payments(academyId).doc().set({
      invoiceId,
      payssamInvoiceId: payssamResult.invoiceId,
      studentId: invoice.studentId,
      studentName: invoice.studentName,
      parentPhone: invoice.parentPhone,
      amount: invoice.totalAmount,
      productName,
      status: 'pending',
      paymentUrl: payssamResult.paymentUrl,
      shortUrl: payssamResult.shortUrl,
      requestedBy: user.id,
      requestedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
    });

    // 감사 로그 기록
    await logAudit('payment_request', {
      userId: user.id,
      userType: user.type,
      academyId,
      targetId: invoiceId,
      targetType: 'invoice',
      details: {
        amount: invoice.totalAmount,
        studentId: invoice.studentId,
        studentName: invoice.studentName,
        payssamInvoiceId: payssamResult.invoiceId,
      },
    });

    return res.status(200).json({
      ok: true,
      message: '결제 요청이 발송되었습니다',
      payment: {
        invoiceId,
        payssamInvoiceId: payssamResult.invoiceId,
        paymentUrl: payssamResult.paymentUrl,
        shortUrl: payssamResult.shortUrl,
        amount: invoice.totalAmount,
        dueDate,
      },
    });
  } catch (error) {
    logError('Payment request error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: error.message || '서버 오류가 발생했습니다',
    });
  }
}
