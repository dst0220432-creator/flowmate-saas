/**
 * 학부모 - 결제 정보 조회 API
 * /api/parent/payment
 *
 * GET: 청구서 목록 및 결제 상태 조회
 *
 * 데이터 소스: invoices 컬렉션 (통합 스키마)
 */
import { db, collections, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
import { logError } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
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

  // 학부모 권한 확인
  if (authResult.user.type !== UserType.PARENT) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '학부모 권한이 필요합니다',
    });
  }

  try {
    const { academyId, studentId, month, status } = req.query;
    const parentId = authResult.user.parentId;

    if (!parentId) {
      return res.status(400).json({
        ok: false,
        error: 'NO_PARENT_ID',
        message: '학부모 정보가 없습니다',
      });
    }

    // 학부모 정보 조회
    const parentDoc = await collections.parents().doc(parentId).get();
    if (!parentDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'PARENT_NOT_FOUND',
        message: '학부모 정보를 찾을 수 없습니다',
      });
    }

    const parentData = parentDoc.data();
    const parentPhone = parentData.phone1;

    // 특정 학원이 지정된 경우
    if (academyId) {
      return handleSingleAcademy(req, res, academyId, parentPhone, studentId, month, status);
    }

    // 모든 학원의 청구서 조회
    return handleAllAcademies(req, res, parentPhone, month, status);
  } catch (error) {
    logError('Parent payment error', error, { parentId: authResult.user?.parentId });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * 특정 학원의 청구서 조회
 */
async function handleSingleAcademy(req, res, academyId, parentPhone, studentId, month, status) {
  // 해당 학원에서 이 학부모의 자녀 확인
  const enrollmentsSnapshot = await collections.enrollments(academyId)
    .where('parentPhone', '==', parentPhone)
    .where('status', '==', 'active')
    .get();

  if (enrollmentsSnapshot.empty) {
    return res.status(403).json({
      ok: false,
      error: 'NO_ENROLLMENT',
      message: '해당 학원에 등록된 자녀가 없습니다',
    });
  }

  const studentIds = enrollmentsSnapshot.docs.map(doc => doc.id);

  // 특정 학생 지정 시 권한 확인
  if (studentId && !studentIds.includes(studentId)) {
    return res.status(403).json({
      ok: false,
      error: 'NOT_YOUR_CHILD',
      message: '자녀 정보에 접근할 수 없습니다',
    });
  }

  const targetStudentIds = studentId ? [studentId] : studentIds;

  // invoices 컬렉션에서 조회
  let invoicesQuery = collections.invoices(academyId);

  // 월 필터가 있으면 적용
  if (month) {
    invoicesQuery = invoicesQuery.where('month', '==', month);
  }

  const invoicesSnapshot = await invoicesQuery.limit(100).get();

  let payments = [];
  invoicesSnapshot.docs.forEach(doc => {
    const data = doc.data();

    // 이 학부모의 자녀인지 확인
    if (!targetStudentIds.includes(data.studentId)) return;

    // 상태 필터
    if (status) {
      const mappedStatus = data.status === 'paid' ? 'paid' :
                          data.status === 'pending' || data.status === 'sent' ? 'unpaid' :
                          data.status;
      if (mappedStatus !== status) return;
    }

    payments.push({
      id: doc.id,
      academyId,
      month: data.month,
      studentId: data.studentId,
      studentName: data.studentName,
      amount: data.totalAmount || 0,
      subtotal: data.subtotal || 0,
      discountTotal: data.discountTotal || 0,
      status: data.status === 'paid' ? 'paid' : 'unpaid',
      dueDate: data.dueDate?.toDate?.()?.toISOString() || data.dueDate || null,
      paidAt: data.paidAt?.toDate?.()?.toISOString() || data.paidAt || null,
      paymentMethod: data.paymentMethod || null,
      items: data.items || [],
      discounts: data.discounts || [],
      memo: data.memo || null,
      createdAt: data.createdAt?.toDate?.()?.toISOString() || null,
    });
  });

  // 최신순 정렬
  payments.sort((a, b) => {
    const dateA = new Date(a.createdAt || 0);
    const dateB = new Date(b.createdAt || 0);
    return dateB - dateA;
  });

  // 통계
  const stats = {
    total: payments.length,
    unpaid: payments.filter(p => p.status === 'unpaid').length,
    paid: payments.filter(p => p.status === 'paid').length,
    unpaidAmount: payments.filter(p => p.status === 'unpaid').reduce((sum, p) => sum + p.amount, 0),
    paidAmount: payments.filter(p => p.status === 'paid').reduce((sum, p) => sum + p.amount, 0),
  };

  return res.status(200).json({
    ok: true,
    payments,
    stats,
  });
}

/**
 * 모든 학원의 청구서 조회 (다중 학원 지원)
 */
async function handleAllAcademies(req, res, parentPhone, month, status) {
  // 모든 학원에서 이 학부모의 등록 정보 찾기
  const academiesSnapshot = await collections.academies().get();

  let allPayments = [];

  for (const academyDoc of academiesSnapshot.docs) {
    const academyId = academyDoc.id;
    const academyData = academyDoc.data();

    // 해당 학원에서 이 학부모의 자녀 찾기
    const enrollmentsSnapshot = await collections.enrollments(academyId)
      .where('parentPhone', '==', parentPhone)
      .where('status', '==', 'active')
      .limit(20)
      .get();

    if (enrollmentsSnapshot.empty) continue;

    const studentIds = enrollmentsSnapshot.docs.map(doc => doc.id);

    // invoices 조회
    let invoicesQuery = collections.invoices(academyId);

    if (month) {
      invoicesQuery = invoicesQuery.where('month', '==', month);
    }

    const invoicesSnapshot = await invoicesQuery.limit(50).get();

    invoicesSnapshot.docs.forEach(doc => {
      const data = doc.data();

      // 이 학부모의 자녀인지 확인
      if (!studentIds.includes(data.studentId)) return;

      // 상태 필터
      if (status) {
        const mappedStatus = data.status === 'paid' ? 'paid' : 'unpaid';
        if (mappedStatus !== status) return;
      }

      allPayments.push({
        id: doc.id,
        academyId,
        academyName: academyData.name,
        month: data.month,
        studentId: data.studentId,
        studentName: data.studentName,
        amount: data.totalAmount || 0,
        subtotal: data.subtotal || 0,
        discountTotal: data.discountTotal || 0,
        status: data.status === 'paid' ? 'paid' : 'unpaid',
        dueDate: data.dueDate?.toDate?.()?.toISOString() || data.dueDate || null,
        paidAt: data.paidAt?.toDate?.()?.toISOString() || data.paidAt || null,
        paymentMethod: data.paymentMethod || null,
        items: data.items || [],
        discounts: data.discounts || [],
        memo: data.memo || null,
        createdAt: data.createdAt?.toDate?.()?.toISOString() || null,
      });
    });
  }

  // 최신순 정렬
  allPayments.sort((a, b) => {
    const dateA = new Date(a.createdAt || 0);
    const dateB = new Date(b.createdAt || 0);
    return dateB - dateA;
  });

  // 통계
  const stats = {
    total: allPayments.length,
    unpaid: allPayments.filter(p => p.status === 'unpaid').length,
    paid: allPayments.filter(p => p.status === 'paid').length,
    unpaidAmount: allPayments.filter(p => p.status === 'unpaid').reduce((sum, p) => sum + p.amount, 0),
    paidAmount: allPayments.filter(p => p.status === 'paid').reduce((sum, p) => sum + p.amount, 0),
  };

  return res.status(200).json({
    ok: true,
    payments: allPayments.slice(0, 100),
    stats,
  });
}
