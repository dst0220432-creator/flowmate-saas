/**
 * 학원 결제 내역 관리 API
 * /api/academy/payments
 *
 * GET: 결제 내역 목록 조회
 * POST: 결제 기록 추가 (수동 결제 처리)
 * PUT: 결제 상태 수정
 *
 * 데이터 흐름:
 * 1. invoices 컬렉션: 청구서 (할당된 수강료)
 * 2. payments 컬렉션: 실제 결제 기록 (invoiceId 참조)
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
import { logAudit, logError } from '../_core/logger.js';
import { PAYMENT } from '../_core/constants.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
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

  // 학원 스태프 권한 확인 (학부모 제외)
  if (user.type !== UserType.ACADEMY_ADMIN && user.type !== UserType.TEACHER && user.type !== UserType.SUPERADMIN) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '학원 스태프 권한이 필요합니다',
    });
  }

  // 학원 ID 결정 (IDOR 방지: 슈퍼관리자만 다른 학원 접근 가능)
  let academyId = user.academyId;
  if (req.query.academyId) {
    if (user.type === UserType.SUPERADMIN) {
      academyId = req.query.academyId;
    } else if (req.query.academyId !== user.academyId) {
      return res.status(403).json({
        ok: false,
        error: 'FORBIDDEN',
        message: '다른 학원의 결제 정보에 접근할 수 없습니다',
      });
    }
  }

  if (!academyId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ACADEMY_ID',
      message: '학원 ID가 필요합니다',
    });
  }

  try {
    switch (req.method) {
      case 'GET':
        return handleGet(req, res, academyId, user);
      case 'POST':
        return handlePost(req, res, academyId, user);
      case 'PUT':
        return handlePut(req, res, academyId, user);
      default:
        return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
    }
  } catch (error) {
    logError('Academy payments error', error, { academyId });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * 결제 내역 조회
 * - invoices 컬렉션에서 결제완료(paid) 상태인 것들을 조회
 * - 또는 payments 컬렉션에서 직접 조회
 *
 * Query params:
 * - month: YYYY-MM 형식
 * - status: completed, pending, failed, refunded
 * - studentId: 특정 학생만
 */
async function handleGet(req, res, academyId, user) {
  const { month, status, studentId, source = 'invoices' } = req.query;

  // 결제 완료된 invoices 기반으로 조회 (기본)
  if (source === 'invoices') {
    let query = collections.invoices(academyId);

    // 월 필터
    if (month) {
      query = query.where('month', '==', month);
    }

    const snapshot = await query.limit(200).get();

    let payments = [];
    snapshot.docs.forEach(doc => {
      const data = doc.data();

      // status 필터 매핑: invoices의 'paid' -> payments의 'completed'
      const paymentStatus = data.status === 'paid' ? 'completed' :
                           data.status === 'cancelled' ? 'failed' : 'pending';

      if (status && paymentStatus !== status) return;
      if (studentId && data.studentId !== studentId) return;

      // 결제 완료된 것들만 기본적으로 반환 (status 필터 없을 때)
      if (!status && data.status !== 'paid') return;

      payments.push({
        id: doc.id,
        invoiceId: doc.id,
        studentId: data.studentId,
        studentName: data.studentName,
        parentId: data.parentId,
        parentPhone: data.parentPhone,
        month: data.month,
        amount: data.totalAmount,
        description: (data.items || []).map(i => i.name).join(', ') || '수강료',
        method: data.paymentMethod || 'unknown',
        status: paymentStatus,
        paidAt: data.paidAt,
        createdAt: data.createdAt,
        memo: data.memo,
      });
    });

    // 최신순 정렬
    payments.sort((a, b) => {
      const dateA = a.paidAt?.toDate?.() || a.paidAt || a.createdAt?.toDate?.() || new Date(0);
      const dateB = b.paidAt?.toDate?.() || b.paidAt || b.createdAt?.toDate?.() || new Date(0);
      return new Date(dateB) - new Date(dateA);
    });

    // 통계 계산
    const stats = {
      total: payments.length,
      totalAmount: payments.reduce((sum, p) => sum + (p.amount || 0), 0),
      byStatus: {
        completed: payments.filter(p => p.status === 'completed').length,
        pending: payments.filter(p => p.status === 'pending').length,
        failed: payments.filter(p => p.status === 'failed').length,
      }
    };

    return res.status(200).json({
      ok: true,
      payments: payments.slice(0, 100), // 최대 100개
      stats,
    });
  }

  // payments 컬렉션에서 직접 조회 (레거시 또는 외부 결제)
  let paymentsQuery = collections.payments(academyId);

  if (month) {
    // month 필드가 있는 경우
    paymentsQuery = paymentsQuery.where('month', '==', month);
  }

  const paymentsSnapshot = await paymentsQuery.limit(200).get();

  let payments = [];
  paymentsSnapshot.docs.forEach(doc => {
    const data = doc.data();
    if (status && data.status !== status) return;
    if (studentId && data.studentId !== studentId) return;

    payments.push({
      id: doc.id,
      invoiceId: data.invoiceId,
      studentId: data.studentId,
      studentName: data.studentName,
      amount: data.amount,
      description: data.description,
      method: data.method,
      status: data.status,
      paidAt: data.paidAt,
      createdAt: data.createdAt,
      memo: data.memo,
    });
  });

  // 최신순 정렬
  payments.sort((a, b) => {
    const dateA = a.createdAt?.toDate?.() || new Date(a.createdAt || 0);
    const dateB = b.createdAt?.toDate?.() || new Date(b.createdAt || 0);
    return dateB - dateA;
  });

  return res.status(200).json({
    ok: true,
    payments: payments.slice(0, 100),
  });
}

/**
 * 수동 결제 기록 추가
 * - 현금, 계좌이체 등 외부 결제 시 수동 기록
 * - invoiceId가 있으면 해당 청구서도 paid 상태로 업데이트
 */
async function handlePost(req, res, academyId, user) {
  // 관리자 권한 확인
  if (user.type !== UserType.ACADEMY_ADMIN && user.type !== UserType.SUPERADMIN) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '관리자 권한이 필요합니다',
    });
  }

  const {
    invoiceId,
    studentId,
    studentName,
    amount,
    method,
    description,
    memo,
    paidAt,
  } = req.body;

  // 금액 유효성 검사 (타입, 범위)
  const parsedAmount = Number(amount);
  if (typeof amount !== 'number' && typeof amount !== 'string') {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_AMOUNT_TYPE',
      message: '금액은 숫자여야 합니다',
    });
  }
  if (isNaN(parsedAmount) || parsedAmount <= 0) {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_AMOUNT',
      message: '유효한 결제 금액이 필요합니다',
    });
  }
  // 최대 금액 제한
  if (parsedAmount > PAYMENT.MAX_AMOUNT) {
    return res.status(400).json({
      ok: false,
      error: 'AMOUNT_TOO_LARGE',
      message: `결제 금액은 ${PAYMENT.MAX_AMOUNT.toLocaleString()}원을 초과할 수 없습니다`,
    });
  }

  const batch = db.batch();

  // 결제 기록 생성
  const paymentRef = collections.payments(academyId).doc();
  const paymentData = {
    invoiceId: invoiceId || null,
    studentId: studentId || null,
    studentName: studentName || null,
    amount: parsedAmount,
    method: method || 'manual',
    description: description || '수동 결제',
    status: 'completed',
    paidAt: paidAt ? new Date(paidAt) : FieldValue.serverTimestamp(),
    createdBy: user.id,
    createdAt: FieldValue.serverTimestamp(),
    memo: memo || null,
  };

  // invoiceId가 있으면 청구서 검증 및 상태 업데이트
  let invoiceData = null;
  let amountMismatch = false;

  if (invoiceId) {
    const invoiceRef = collections.invoices(academyId).doc(invoiceId);
    const invoiceDoc = await invoiceRef.get();

    if (!invoiceDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'INVOICE_NOT_FOUND',
        message: '청구서를 찾을 수 없습니다',
      });
    }

    invoiceData = invoiceDoc.data();

    // 이미 결제된 청구서인지 확인
    if (invoiceData.status === 'paid') {
      return res.status(400).json({
        ok: false,
        error: 'INVOICE_ALREADY_PAID',
        message: '이미 결제된 청구서입니다',
      });
    }

    // 결제 금액과 청구서 금액 비교 (회계 무결성)
    const invoiceAmount = invoiceData.totalAmount || 0;
    if (parsedAmount !== invoiceAmount) {
      amountMismatch = true;
      // 금액 불일치 시 경고하지만 계속 진행 (부분 결제 또는 추가 결제 가능)
      // 단, 금액 차이가 너무 크면 경고
      const diff = Math.abs(parsedAmount - invoiceAmount);
      const diffPercent = (diff / invoiceAmount) * 100;

      if (diffPercent > 50) {
        // 50% 이상 차이나면 확인 필요
        return res.status(400).json({
          ok: false,
          error: 'AMOUNT_MISMATCH_TOO_LARGE',
          message: `결제 금액(${parsedAmount.toLocaleString()}원)과 청구서 금액(${invoiceAmount.toLocaleString()}원)의 차이가 너무 큽니다. 확인 후 다시 시도해주세요.`,
          invoiceAmount,
          paymentAmount: parsedAmount,
        });
      }
    }

    batch.update(invoiceRef, {
      status: 'paid',
      paymentMethod: method || 'manual',
      paymentId: paymentRef.id,
      paidAt: paidAt ? new Date(paidAt) : FieldValue.serverTimestamp(),
      paidAmount: parsedAmount,
      amountMismatch, // 금액 불일치 플래그 기록
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  // 결제 기록에 금액 불일치 정보 추가
  if (amountMismatch && invoiceData) {
    paymentData.amountMismatch = true;
    paymentData.invoiceAmount = invoiceData.totalAmount;
  }

  batch.set(paymentRef, paymentData);

  await batch.commit();

  // 감사 로그 기록 (결제 기록은 금융 거래이므로 반드시 기록)
  await logAudit('payment_record', {
    userId: user.id,
    userType: user.type,
    academyId,
    targetId: paymentRef.id,
    targetType: 'payment',
    details: {
      amount: parsedAmount,
      method: method || 'manual',
      studentId: studentId || null,
      studentName: studentName || null,
      invoiceId: invoiceId || null,
    },
  });

  return res.status(201).json({
    ok: true,
    message: '결제가 기록되었습니다',
    payment: {
      id: paymentRef.id,
      ...paymentData,
    },
  });
}

/**
 * 결제 상태 수정
 * - 환불 처리 등
 */
async function handlePut(req, res, academyId, user) {
  // 관리자 권한 확인
  if (user.type !== UserType.ACADEMY_ADMIN && user.type !== UserType.SUPERADMIN) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '관리자 권한이 필요합니다',
    });
  }

  const { paymentId, invoiceId } = req.query;
  const { status, memo, refundReason } = req.body;

  if (!paymentId && !invoiceId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ID',
      message: 'paymentId 또는 invoiceId가 필요합니다',
    });
  }

  const batch = db.batch();

  // invoiceId로 직접 업데이트하는 경우 (invoices 기반)
  if (invoiceId) {
    const invoiceRef = collections.invoices(academyId).doc(invoiceId);
    const invoiceDoc = await invoiceRef.get();

    if (!invoiceDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'NOT_FOUND',
        message: '청구서를 찾을 수 없습니다',
      });
    }

    const updates = {
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: user.id,
    };

    // 환불 처리
    if (status === 'refunded') {
      updates.status = 'cancelled';
      updates.refundedAt = FieldValue.serverTimestamp();
      updates.refundReason = refundReason || null;
    } else if (status) {
      // status 매핑: completed -> paid, pending -> pending
      updates.status = status === 'completed' ? 'paid' : status;
    }

    if (memo !== undefined) {
      updates.memo = memo;
    }

    batch.update(invoiceRef, updates);
    await batch.commit();

    // 감사 로그 (환불 등 상태 변경은 반드시 기록)
    await logAudit('payment_status_update', {
      userId: user.id,
      userType: user.type,
      academyId,
      targetId: invoiceId,
      targetType: 'invoice',
      details: {
        newStatus: status,
        refundReason: refundReason || null,
      },
    });

    return res.status(200).json({
      ok: true,
      message: '결제 상태가 수정되었습니다',
    });
  }

  // paymentId로 payments 컬렉션 업데이트
  const paymentRef = collections.payments(academyId).doc(paymentId);
  const paymentDoc = await paymentRef.get();

  if (!paymentDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '결제 기록을 찾을 수 없습니다',
    });
  }

  const updates = {
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: user.id,
  };

  if (status) {
    updates.status = status;
    if (status === 'refunded') {
      updates.refundedAt = FieldValue.serverTimestamp();
      updates.refundReason = refundReason || null;
    }
  }

  if (memo !== undefined) {
    updates.memo = memo;
  }

  batch.update(paymentRef, updates);

  // 연결된 invoice가 있으면 함께 업데이트
  const paymentData = paymentDoc.data();
  if (paymentData.invoiceId) {
    const invoiceRef = collections.invoices(academyId).doc(paymentData.invoiceId);
    const invoiceDoc = await invoiceRef.get();

    if (invoiceDoc.exists) {
      const invoiceUpdates = {
        updatedAt: FieldValue.serverTimestamp(),
      };

      if (status === 'refunded') {
        invoiceUpdates.status = 'cancelled';
        invoiceUpdates.refundedAt = FieldValue.serverTimestamp();
      }

      batch.update(invoiceRef, invoiceUpdates);
    }
  }

  await batch.commit();

  // 감사 로그 (환불 등 상태 변경은 반드시 기록)
  await logAudit('payment_status_update', {
    userId: user.id,
    userType: user.type,
    academyId,
    targetId: paymentId,
    targetType: 'payment',
    details: {
      newStatus: status,
      refundReason: refundReason || null,
      linkedInvoiceId: paymentData.invoiceId || null,
    },
  });

  return res.status(200).json({
    ok: true,
    message: '결제 상태가 수정되었습니다',
  });
}
