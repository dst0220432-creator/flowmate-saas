/**
 * 결제선생 웹훅 처리
 * /api/webhooks/payssam
 *
 * 결제선생에서 결제 상태 변경 시 호출
 *
 * 이벤트 타입:
 * - payment.completed: 결제 완료
 * - payment.failed: 결제 실패
 * - payment.cancelled: 결제 취소
 * - refund.completed: 환불 완료
 * - invoice.expired: 청구서 만료
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import {
  verifyWebhookSignature,
  WebhookEventType,
  mapPaymentStatus,
} from '../_core/payssam.js';
import { logInfo, logError, logWarn, logAudit } from '../_core/logger.js';

export default async function handler(req, res) {
  // 웹훅은 POST만 허용
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  if (!isFirebaseInitialized()) {
    return res.status(500).json({ ok: false, error: 'SERVER_CONFIG_ERROR' });
  }

  try {
    // 웹훅 서명 검증
    const signature = req.headers['x-payssam-signature'] || req.headers['x-webhook-signature'];
    const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);

    if (!verifyWebhookSignature(signature, rawBody)) {
      logWarn('Webhook signature verification failed', { signature: signature?.substring(0, 16) });
      return res.status(401).json({
        ok: false,
        error: 'INVALID_SIGNATURE',
        message: '웹훅 서명 검증 실패',
      });
    }

    const payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;

    const {
      event,
      event_type,
      data,
    } = payload;

    const eventType = event || event_type;

    logInfo('PaySSAM Webhook received', {
      eventType,
      orderId: data?.order_id,
      invoiceId: data?.invoice_id,
    });

    // 주문 ID (우리의 invoice ID)
    const orderId = data?.order_id;
    const payssamInvoiceId = data?.invoice_id;

    if (!orderId && !payssamInvoiceId) {
      return res.status(400).json({
        ok: false,
        error: 'MISSING_ORDER_ID',
        message: 'order_id 또는 invoice_id가 필요합니다',
      });
    }

    // 청구서 찾기
    let invoiceRef = null;
    let invoiceDoc = null;
    let academyId = null;

    // order_id로 직접 찾기 (우리의 invoice ID)
    if (orderId) {
      // 모든 학원에서 해당 청구서 찾기
      const academiesSnap = await collections.academies().get();

      for (const academyDoc of academiesSnap.docs) {
        const ref = collections.invoices(academyDoc.id).doc(orderId);
        const doc = await ref.get();
        if (doc.exists) {
          invoiceRef = ref;
          invoiceDoc = doc;
          academyId = academyDoc.id;
          break;
        }
      }
    }

    // payssamInvoiceId로 찾기
    if (!invoiceDoc && payssamInvoiceId) {
      const academiesSnap = await collections.academies().get();

      for (const academyDocRef of academiesSnap.docs) {
        const invoicesSnap = await collections.invoices(academyDocRef.id)
          .where('payssamInvoiceId', '==', payssamInvoiceId)
          .limit(1)
          .get();

        if (!invoicesSnap.empty) {
          invoiceRef = invoicesSnap.docs[0].ref;
          invoiceDoc = invoicesSnap.docs[0];
          academyId = academyDocRef.id;
          break;
        }
      }
    }

    if (!invoiceDoc) {
      logWarn('Invoice not found for webhook', { orderId, payssamInvoiceId });
      // 200 반환하여 재시도 방지
      return res.status(200).json({
        ok: true,
        message: '청구서를 찾을 수 없지만 웹훅은 정상 처리됨',
      });
    }

    const invoice = invoiceDoc.data();

    // 이벤트 타입별 처리
    switch (eventType) {
      case WebhookEventType.PAYMENT_COMPLETED:
      case 'payment.completed':
      case 'paid':
        await handlePaymentCompleted(invoiceRef, invoice, data, academyId);
        break;

      case WebhookEventType.PAYMENT_FAILED:
      case 'payment.failed':
      case 'failed':
        await handlePaymentFailed(invoiceRef, invoice, data, academyId);
        break;

      case WebhookEventType.PAYMENT_CANCELLED:
      case 'payment.cancelled':
      case 'cancelled':
        await handlePaymentCancelled(invoiceRef, invoice, data, academyId);
        break;

      case WebhookEventType.REFUND_COMPLETED:
      case 'refund.completed':
      case 'refunded':
        await handleRefundCompleted(invoiceRef, invoice, data, academyId);
        break;

      case WebhookEventType.INVOICE_EXPIRED:
      case 'invoice.expired':
      case 'expired':
        await handleInvoiceExpired(invoiceRef, invoice, data, academyId);
        break;

      default:
        logWarn('Unknown webhook event type', { eventType });
    }

    return res.status(200).json({
      ok: true,
      message: '웹훅 처리 완료',
    });
  } catch (error) {
    logError('Webhook processing error', error);
    // 500 에러는 결제선생이 재시도할 수 있으므로 주의
    return res.status(200).json({
      ok: false,
      error: 'PROCESSING_ERROR',
      message: '웹훅 처리 중 오류가 발생했습니다',
    });
  }
}

/**
 * 결제 완료 처리
 */
async function handlePaymentCompleted(invoiceRef, invoice, data, academyId) {
  const paidAt = data.paid_at ? new Date(data.paid_at) : new Date();
  const paymentMethod = data.payment_method || 'card';

  await invoiceRef.update({
    status: 'paid',
    paidAt,
    paymentMethod,
    payssamTransactionId: data.transaction_id || data.tid,
    updatedAt: FieldValue.serverTimestamp(),
  });

  // payments 컬렉션에도 기록
  const paymentsSnap = await collections.payments(academyId)
    .where('invoiceId', '==', invoiceRef.id)
    .where('status', '==', 'pending')
    .limit(1)
    .get();

  if (!paymentsSnap.empty) {
    await paymentsSnap.docs[0].ref.update({
      status: 'completed',
      paidAt,
      paymentMethod,
      transactionId: data.transaction_id || data.tid,
      updatedAt: FieldValue.serverTimestamp(),
    });
  } else {
    // 결제 기록이 없으면 새로 생성
    await collections.payments(academyId).doc().set({
      invoiceId: invoiceRef.id,
      payssamInvoiceId: invoice.payssamInvoiceId,
      studentId: invoice.studentId,
      studentName: invoice.studentName,
      parentPhone: invoice.parentPhone,
      amount: invoice.totalAmount,
      status: 'completed',
      paymentMethod,
      paidAt,
      transactionId: data.transaction_id || data.tid,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  // SMS 알림 발송 (선택)
  try {
    const { sendSMS } = await import('../_core/sms.js');
    const academyDoc = await collections.academies().doc(academyId).get();
    const academyName = academyDoc.exists ? academyDoc.data().name : '학원';

    await sendSMS(
      invoice.parentPhone,
      `[${academyName}] ${invoice.studentName} 학생의 ${invoice.month?.replace('-', '년 ')}월 수강료 ${invoice.totalAmount.toLocaleString()}원이 결제 완료되었습니다. 감사합니다.`
    );
  } catch (smsError) {
    logError('Payment completion SMS error', smsError, { invoiceId: invoiceRef.id });
  }

  // 감사 로그
  await logAudit('payment_completed', {
    userId: null, // 시스템(웹훅)에서 처리
    userType: 'system',
    academyId,
    targetId: invoiceRef.id,
    targetType: 'invoice',
    details: {
      amount: invoice.totalAmount,
      studentName: invoice.studentName,
      paymentMethod,
    },
  });

  logInfo('Payment completed', { invoiceId: invoiceRef.id, amount: invoice.totalAmount });
}

/**
 * 결제 실패 처리
 */
async function handlePaymentFailed(invoiceRef, invoice, data, academyId) {
  await invoiceRef.update({
    paymentFailedAt: FieldValue.serverTimestamp(),
    paymentFailReason: data.fail_reason || data.message || '결제 실패',
    updatedAt: FieldValue.serverTimestamp(),
  });

  // payments 컬렉션 업데이트
  const paymentsSnap = await collections.payments(academyId)
    .where('invoiceId', '==', invoiceRef.id)
    .where('status', '==', 'pending')
    .limit(1)
    .get();

  if (!paymentsSnap.empty) {
    await paymentsSnap.docs[0].ref.update({
      status: 'failed',
      failReason: data.fail_reason || data.message,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  logWarn('Payment failed', { invoiceId: invoiceRef.id, reason: data.fail_reason });
}

/**
 * 결제 취소 처리
 */
async function handlePaymentCancelled(invoiceRef, invoice, data, academyId) {
  await invoiceRef.update({
    status: 'cancelled',
    cancelledAt: FieldValue.serverTimestamp(),
    cancelReason: data.cancel_reason || data.reason || '결제 취소',
    updatedAt: FieldValue.serverTimestamp(),
  });

  logInfo('Payment cancelled', { invoiceId: invoiceRef.id, reason: data.cancel_reason || data.reason });
}

/**
 * 환불 완료 처리
 */
async function handleRefundCompleted(invoiceRef, invoice, data, academyId) {
  const refundAmount = data.refund_amount || invoice.totalAmount;
  const isFullRefund = refundAmount >= invoice.totalAmount;

  await invoiceRef.update({
    status: isFullRefund ? 'refunded' : 'partial_refund',
    refundAmount,
    refundedAt: FieldValue.serverTimestamp(),
    refundReason: data.refund_reason || data.reason,
    updatedAt: FieldValue.serverTimestamp(),
  });

  // 환불 기록 저장
  await collections.payments(academyId).doc().set({
    invoiceId: invoiceRef.id,
    type: 'refund',
    studentId: invoice.studentId,
    studentName: invoice.studentName,
    parentPhone: invoice.parentPhone,
    amount: -refundAmount, // 음수로 저장
    status: 'completed',
    refundReason: data.refund_reason || data.reason,
    refundedAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
  });

  await logAudit('refund_completed', {
    userId: null, // 시스템(웹훅)에서 처리
    userType: 'system',
    academyId,
    targetId: invoiceRef.id,
    targetType: 'invoice',
    details: { refundAmount, reason: data.refund_reason || data.reason },
  });

  logInfo('Refund completed', { invoiceId: invoiceRef.id, refundAmount });
}

/**
 * 청구서 만료 처리
 */
async function handleInvoiceExpired(invoiceRef, invoice, data, academyId) {
  await invoiceRef.update({
    status: 'overdue',
    expiredAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  logInfo('Invoice expired', { invoiceId: invoiceRef.id });
}
