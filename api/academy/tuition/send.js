/**
 * 청구서 발송 API
 * /api/academy/tuition/send
 *
 * POST: 청구서 SMS 발송
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../../_core/firebase.js';
import { verifyToken, UserType } from '../../_core/auth.js';
import { sendPaymentSMS, sendSMS } from '../../_core/sms.js';
import { createPaymentInvoice, isPayssamConfigured } from '../../_core/payssam.js';
import { logError } from '../../_core/logger.js';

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

  // 관리자 권한 확인
  if (user.type !== UserType.ACADEMY_ADMIN && user.type !== UserType.SUPERADMIN) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '관리자 권한이 필요합니다',
    });
  }

  const academyId = req.body.academyId || req.query.academyId || user.academyId;
  if (!academyId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ACADEMY_ID',
      message: '학원 ID가 필요합니다',
    });
  }

  try {
    const { action } = req.body;

    switch (action) {
      case 'send_single':
        return handleSendSingle(req, res, academyId, user);
      case 'send_bulk':
        return handleSendBulk(req, res, academyId, user);
      case 'send_reminder':
        return handleSendReminder(req, res, academyId, user);
      default:
        return res.status(400).json({
          ok: false,
          error: 'INVALID_ACTION',
          message: '올바른 액션을 지정해주세요 (send_single, send_bulk, send_reminder)',
        });
    }
  } catch (error) {
    logError('Tuition send error', error, { academyId });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * 개별 청구서 발송
 * usePayssam: true면 결제선생 API로 발송, false면 자체 SMS 발송
 */
async function handleSendSingle(req, res, academyId, user) {
  const { invoiceId, usePayssam = true } = req.body;

  if (!invoiceId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_INVOICE_ID',
      message: '청구서 ID가 필요합니다',
    });
  }

  const invoiceRef = db.collection('academies').doc(academyId).collection('invoices').doc(invoiceId);
  const invoiceDoc = await invoiceRef.get();

  if (!invoiceDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '청구서를 찾을 수 없습니다',
    });
  }

  const invoice = invoiceDoc.data();

  // 이미 결제된 청구서는 발송 불가
  if (invoice.status === 'paid') {
    return res.status(400).json({
      ok: false,
      error: 'ALREADY_PAID',
      message: '이미 결제된 청구서입니다',
    });
  }

  // 학원 정보 조회
  const academyDoc = await collections.academy(academyId).get();
  const academy = academyDoc.exists ? academyDoc.data() : { name: 'Flow Mate', code: '' };
  const academyName = academy.name;
  const academyCode = academy.code;

  // 납부 기한 계산
  let dueDateStr;
  if (invoice.dueDate) {
    const dueDate = invoice.dueDate.toDate ? invoice.dueDate.toDate() : new Date(invoice.dueDate);
    dueDateStr = dueDate.toISOString().split('T')[0];
  } else {
    const due = new Date();
    due.setDate(due.getDate() + 7);
    dueDateStr = due.toISOString().split('T')[0];
  }

  // 결제선생 API 사용 여부 결정
  const shouldUsePayssam = usePayssam && (isPayssamConfigured() || process.env.PAYSSAM_TEST_MODE === 'true');

  let sendResult;

  if (shouldUsePayssam) {
    // 결제선생으로 청구서 생성 및 발송
    try {
      const monthLabel = invoice.month ? `${invoice.month.replace('-', '년 ')}월` : '';
      const productName = `${academyName} ${monthLabel} 수강료`;

      const payssamResult = await createPaymentInvoice({
        storeId: academy.payssamStoreId || academyId,
        customerName: invoice.studentName || invoice.parentPhone,
        customerPhone: invoice.parentPhone,
        amount: invoice.totalAmount,
        productName,
        orderId: invoiceId,
        dueDate: dueDateStr,
        memo: invoice.memo || '',
        sendSms: true,
        sendKakao: false,
      });

      sendResult = {
        ok: true,
        method: 'payssam',
        payssamInvoiceId: payssamResult.invoiceId,
        paymentUrl: payssamResult.paymentUrl,
        shortUrl: payssamResult.shortUrl,
      };

      // 발송 기록 업데이트
      await invoiceRef.update({
        status: 'sent',
        payssamInvoiceId: payssamResult.invoiceId,
        paymentUrl: payssamResult.paymentUrl,
        shortUrl: payssamResult.shortUrl,
        sentAt: FieldValue.serverTimestamp(),
        sentBy: user.id,
        sendMethod: 'payssam',
        updatedAt: FieldValue.serverTimestamp(),
      });
    } catch (payssamError) {
      logError('PaySSAM send error', payssamError, { invoiceId });
      // 결제선생 실패 시 자체 SMS로 폴백
      sendResult = await sendViaSMS(invoiceRef, invoice, academyName, academyCode, invoiceId, dueDateStr, user);
    }
  } else {
    // 자체 SMS 발송
    sendResult = await sendViaSMS(invoiceRef, invoice, academyName, academyCode, invoiceId, dueDateStr, user);
  }

  return res.status(200).json({
    ok: true,
    message: '청구서가 발송되었습니다',
    ...sendResult,
  });
}

/**
 * 자체 SMS로 청구서 발송
 */
async function sendViaSMS(invoiceRef, invoice, academyName, academyCode, invoiceId, dueDateStr, user) {
  const paymentUrl = `https://flowmate.co.kr/${academyCode}/payment/${invoiceId}`;
  const dueDateFormatted = new Date(dueDateStr).toLocaleDateString('ko-KR');

  const smsResult = await sendPaymentSMS(
    invoice.parentPhone,
    invoice.studentName,
    invoice.totalAmount,
    dueDateFormatted,
    paymentUrl
  );

  // 발송 기록 업데이트
  await invoiceRef.update({
    status: 'sent',
    paymentUrl,
    sentAt: FieldValue.serverTimestamp(),
    sentBy: user.id,
    sendMethod: 'sms',
    smsResult: {
      ok: smsResult.ok,
      devMode: smsResult.devMode || false,
      error: smsResult.error || null,
    },
    updatedAt: FieldValue.serverTimestamp(),
  });

  return {
    ok: smsResult.ok,
    method: 'sms',
    devMode: smsResult.devMode,
  };
}

/**
 * 자체 SMS로 청구서 발송 (일괄용)
 */
async function sendViaSMSBulk(invoiceRef, invoice, academyName, academyCode, dueDateStr, user) {
  const paymentUrl = `https://flowmate.co.kr/${academyCode}/payment/${invoiceRef.id}`;
  const dueDateFormatted = new Date(dueDateStr).toLocaleDateString('ko-KR');

  const smsResult = await sendPaymentSMS(
    invoice.parentPhone,
    invoice.studentName,
    invoice.totalAmount,
    dueDateFormatted,
    paymentUrl
  );

  // 발송 기록 업데이트
  await invoiceRef.update({
    status: 'sent',
    paymentUrl,
    sentAt: FieldValue.serverTimestamp(),
    sentBy: user.id,
    sendMethod: 'sms',
    smsResult: {
      ok: smsResult.ok,
      devMode: smsResult.devMode || false,
      error: smsResult.error || null,
    },
    updatedAt: FieldValue.serverTimestamp(),
  });

  return smsResult;
}

/**
 * 일괄 청구서 발송
 */
async function handleSendBulk(req, res, academyId, user) {
  const { month, invoiceIds, usePayssam = false } = req.body;

  // 발송 대상 청구서 조회
  let invoices = [];

  if (invoiceIds && invoiceIds.length > 0) {
    // 지정된 청구서들
    for (const id of invoiceIds) {
      const doc = await db.collection('academies').doc(academyId)
        .collection('invoices').doc(id).get();
      if (doc.exists) {
        invoices.push({ id: doc.id, ...doc.data() });
      }
    }
  } else if (month) {
    // 특정 월의 미발송 청구서
    const snapshot = await db.collection('academies').doc(academyId)
      .collection('invoices')
      .where('month', '==', month)
      .where('status', '==', 'pending')
      .get();

    snapshot.forEach(doc => {
      invoices.push({ id: doc.id, ...doc.data() });
    });
  } else {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_PARAMS',
      message: 'month 또는 invoiceIds가 필요합니다',
    });
  }

  if (invoices.length === 0) {
    return res.status(400).json({
      ok: false,
      error: 'NO_INVOICES',
      message: '발송할 청구서가 없습니다',
    });
  }

  // 학원 정보 조회
  const academyDoc = await collections.academy(academyId).get();
  const academy = academyDoc.exists ? academyDoc.data() : { name: 'Flow Mate', code: '' };
  const academyName = academy.name;
  const academyCode = academy.code;

  // 결제선생 API 사용 여부 결정
  const shouldUsePayssam = usePayssam && (isPayssamConfigured() || process.env.PAYSSAM_TEST_MODE === 'true');

  // 일괄 발송
  const results = {
    success: [],
    failed: [],
  };

  for (const invoice of invoices) {
    // 이미 결제된 청구서 건너뜀
    if (invoice.status === 'paid') {
      results.failed.push({
        invoiceId: invoice.id,
        studentName: invoice.studentName,
        reason: '이미 결제됨',
      });
      continue;
    }

    // 전화번호 없으면 건너뜀
    if (!invoice.parentPhone) {
      results.failed.push({
        invoiceId: invoice.id,
        studentName: invoice.studentName,
        reason: '전화번호 없음',
      });
      continue;
    }

    try {
      const invoiceRef = db.collection('academies').doc(academyId)
        .collection('invoices').doc(invoice.id);

      // 납부 기한 계산
      let dueDateStr;
      if (invoice.dueDate) {
        const dueDate = invoice.dueDate.toDate ? invoice.dueDate.toDate() : new Date(invoice.dueDate);
        dueDateStr = dueDate.toISOString().split('T')[0];
      } else {
        const due = new Date();
        due.setDate(due.getDate() + 7);
        dueDateStr = due.toISOString().split('T')[0];
      }

      if (shouldUsePayssam) {
        // 결제선생으로 발송
        try {
          const monthLabel = invoice.month ? `${invoice.month.replace('-', '년 ')}월` : '';
          const productName = `${academyName} ${monthLabel} 수강료`;

          const payssamResult = await createPaymentInvoice({
            storeId: academy.payssamStoreId || academyId,
            customerName: invoice.studentName || invoice.parentPhone,
            customerPhone: invoice.parentPhone,
            amount: invoice.totalAmount,
            productName,
            orderId: invoice.id,
            dueDate: dueDateStr,
            memo: invoice.memo || '',
            sendSms: true,
            sendKakao: false,
          });

          await invoiceRef.update({
            status: 'sent',
            payssamInvoiceId: payssamResult.invoiceId,
            paymentUrl: payssamResult.paymentUrl,
            shortUrl: payssamResult.shortUrl,
            sentAt: FieldValue.serverTimestamp(),
            sentBy: user.id,
            sendMethod: 'payssam',
            updatedAt: FieldValue.serverTimestamp(),
          });

          results.success.push({
            invoiceId: invoice.id,
            studentName: invoice.studentName,
            phone: invoice.parentPhone,
            method: 'payssam',
          });
        } catch (payssamError) {
          // 결제선생 실패 시 SMS로 폴백
          logError('PaySSAM bulk send error', payssamError, { invoiceId: invoice.id });
          const smsResult = await sendViaSMSBulk(invoiceRef, invoice, academyName, academyCode, dueDateStr, user);
          results.success.push({
            invoiceId: invoice.id,
            studentName: invoice.studentName,
            phone: invoice.parentPhone,
            method: 'sms_fallback',
          });
        }
      } else {
        // 자체 SMS로 발송
        await sendViaSMSBulk(invoiceRef, invoice, academyName, academyCode, dueDateStr, user);
        results.success.push({
          invoiceId: invoice.id,
          studentName: invoice.studentName,
          phone: invoice.parentPhone,
          method: 'sms',
        });
      }
    } catch (error) {
      results.failed.push({
        invoiceId: invoice.id,
        studentName: invoice.studentName,
        reason: error.message,
      });
    }
  }

  return res.status(200).json({
    ok: true,
    message: `${results.success.length}건 발송 완료, ${results.failed.length}건 실패`,
    results,
  });
}

/**
 * 미납 독촉 발송
 */
async function handleSendReminder(req, res, academyId, user) {
  const { month, overdueDays = 7 } = req.body;

  // 미납 청구서 조회
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - overdueDays);

  let query = db.collection('academies').doc(academyId)
    .collection('invoices')
    .where('status', 'in', ['pending', 'sent']);

  if (month) {
    query = query.where('month', '==', month);
  }

  const snapshot = await query.get();
  const overdueInvoices = [];

  snapshot.forEach(doc => {
    const data = doc.data();
    // 납부기한이 지났거나 발송 후 일정 기간이 지난 경우
    const dueDate = data.dueDate?.toDate?.() || new Date(data.dueDate);
    if (dueDate && dueDate < cutoffDate) {
      overdueInvoices.push({ id: doc.id, ...data });
    }
  });

  if (overdueInvoices.length === 0) {
    return res.status(200).json({
      ok: true,
      message: '미납 청구서가 없습니다',
      count: 0,
    });
  }

  // 학원 정보 조회
  const academyDoc = await collections.academy(academyId).get();
  const academyName = academyDoc.exists ? academyDoc.data().name : 'Flow Mate';
  const academyCode = academyDoc.exists ? academyDoc.data().code : '';

  // 독촉 발송
  const results = {
    success: [],
    failed: [],
  };

  for (const invoice of overdueInvoices) {
    if (!invoice.parentPhone) {
      results.failed.push({
        invoiceId: invoice.id,
        studentName: invoice.studentName,
        reason: '전화번호 없음',
      });
      continue;
    }

    try {
      const paymentUrl = `https://flowmate.co.kr/${academyCode}/payment/${invoice.id}`;
      const message = `[${academyName}] ${invoice.studentName} 학생 수강료 미납 안내\n금액: ${invoice.totalAmount.toLocaleString()}원\n납부기한이 지났습니다. 빠른 결제 부탁드립니다.\n결제: ${paymentUrl}`;

      const smsResult = await sendSMS(invoice.parentPhone, message);

      // 독촉 기록 업데이트
      await db.collection('academies').doc(academyId)
        .collection('invoices').doc(invoice.id).update({
          status: 'overdue',
          reminderSentAt: FieldValue.serverTimestamp(),
          reminderCount: FieldValue.increment(1),
          updatedAt: FieldValue.serverTimestamp(),
        });

      results.success.push({
        invoiceId: invoice.id,
        studentName: invoice.studentName,
      });
    } catch (error) {
      results.failed.push({
        invoiceId: invoice.id,
        studentName: invoice.studentName,
        reason: error.message,
      });
    }
  }

  return res.status(200).json({
    ok: true,
    message: `${results.success.length}건 독촉 발송 완료`,
    results,
  });
}
