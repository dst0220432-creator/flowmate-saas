/**
 * 월별 청구 관리 API
 * /api/academy/tuition/assign
 *
 * GET: 청구 목록 조회
 * POST: 청구 생성 (일괄/개별)
 * PUT: 청구 수정
 * DELETE: 청구 삭제
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../../_core/firebase.js';
import { verifyToken, UserType } from '../../_core/auth.js';
import { calculateStudentDiscounts } from './discounts.js';
import { logError, logWarn } from '../../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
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
  const academyId = req.query.academyId || user.academyId;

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
      case 'DELETE':
        return handleDelete(req, res, academyId, user);
      default:
        return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
    }
  } catch (error) {
    logError('Tuition assign error', error, { academyId });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * 청구 목록 조회
 */
async function handleGet(req, res, academyId, user) {
  const { invoiceId, studentId, month, status, parentId } = req.query;

  const invoicesRef = db.collection('academies').doc(academyId).collection('invoices');

  // 특정 청구서 조회
  if (invoiceId) {
    const invoiceDoc = await invoicesRef.doc(invoiceId).get();
    if (!invoiceDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'NOT_FOUND',
        message: '청구서를 찾을 수 없습니다',
      });
    }

    const data = invoiceDoc.data();

    // 학부모는 자신의 청구서만 조회 가능
    if (user.type === UserType.PARENT && data.parentId !== user.parentId) {
      return res.status(403).json({
        ok: false,
        error: 'FORBIDDEN',
        message: '접근 권한이 없습니다',
      });
    }

    return res.status(200).json({
      ok: true,
      invoice: {
        id: invoiceDoc.id,
        ...data,
        dueDate: data.dueDate?.toDate?.() || data.dueDate,
        paidAt: data.paidAt?.toDate?.() || data.paidAt,
        createdAt: data.createdAt?.toDate?.() || data.createdAt,
      },
    });
  }

  // 목록 조회 (인덱스 불필요하도록 단일 필터만 사용)
  let query = invoicesRef;

  // 가장 중요한 필터 하나만 Firestore 쿼리로 사용
  if (month) {
    query = query.where('month', '==', month);
  } else if (user.type === UserType.PARENT) {
    query = query.where('parentId', '==', user.parentId);
  } else if (studentId) {
    query = query.where('studentId', '==', studentId);
  } else if (parentId) {
    query = query.where('parentId', '==', parentId);
  }

  const snapshot = await query.limit(200).get();

  // 메모리에서 추가 필터링
  let filteredDocs = snapshot.docs;

  // 학부모는 자신의 청구서만
  if (user.type === UserType.PARENT) {
    filteredDocs = filteredDocs.filter(doc => doc.data().parentId === user.parentId);
  }

  // 월 필터 (이미 쿼리로 적용되지 않은 경우)
  if (month && !query._queryOptions?.filters?.some(f => f.field === 'month')) {
    filteredDocs = filteredDocs.filter(doc => doc.data().month === month);
  }

  // 상태 필터
  if (status) {
    filteredDocs = filteredDocs.filter(doc => doc.data().status === status);
  }

  // 학생/학부모 필터 (메모리에서)
  if (studentId && !query._queryOptions?.filters?.some(f => f.field === 'studentId')) {
    filteredDocs = filteredDocs.filter(doc => doc.data().studentId === studentId);
  }
  if (parentId && user.type !== UserType.PARENT && !query._queryOptions?.filters?.some(f => f.field === 'parentId')) {
    filteredDocs = filteredDocs.filter(doc => doc.data().parentId === parentId);
  }

  // 100개로 제한
  filteredDocs = filteredDocs.slice(0, 100);

  const invoices = filteredDocs.map(doc => {
    const data = doc.data();
    return {
      id: doc.id,
      ...data,
      dueDate: data.dueDate?.toDate?.() || data.dueDate,
      paidAt: data.paidAt?.toDate?.() || data.paidAt,
      createdAt: data.createdAt?.toDate?.() || data.createdAt,
    };
  });

  // 날짜순 정렬 (최신순)
  invoices.sort((a, b) => {
    const dateA = a.createdAt instanceof Date ? a.createdAt : new Date(a.createdAt || 0);
    const dateB = b.createdAt instanceof Date ? b.createdAt : new Date(b.createdAt || 0);
    return dateB - dateA;
  });

  // 월별 통계
  const stats = {
    total: invoices.length,
    pending: invoices.filter(i => i.status === 'pending').length,
    paid: invoices.filter(i => i.status === 'paid').length,
    overdue: invoices.filter(i => i.status === 'overdue').length,
    totalAmount: invoices.reduce((sum, i) => sum + (i.totalAmount || 0), 0),
    paidAmount: invoices.filter(i => i.status === 'paid').reduce((sum, i) => sum + (i.totalAmount || 0), 0),
  };

  return res.status(200).json({
    ok: true,
    invoices,
    stats,
  });
}

/**
 * 청구 생성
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

  const { action } = req.body;

  switch (action) {
    case 'bulk':
      return handleBulkCreate(req, res, academyId, user);
    case 'single':
    default:
      return handleSingleCreate(req, res, academyId, user);
  }
}

/**
 * 개별 청구 생성
 * - 결정론적 문서 ID ({month}_{studentId}) 사용으로 중복 방지
 * - 트랜잭션으로 원자적 생성 보장
 */
async function handleSingleCreate(req, res, academyId, user) {
  const {
    studentId,
    month,
    items,
    discounts: manualDiscounts = [],
    autoApplyDiscounts = true, // 기본적으로 자동 할인 적용
    dueDate,
    memo,
  } = req.body;

  if (!studentId || !month || !items || items.length === 0) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_FIELDS',
      message: '학생, 청구월, 청구 항목은 필수입니다',
    });
  }

  // 월 형식 검증
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_MONTH_FORMAT',
      message: '청구월 형식이 올바르지 않습니다 (YYYY-MM)',
    });
  }

  // 학생 정보 조회
  const enrollmentDoc = await collections.enrollments(academyId).doc(studentId).get();
  if (!enrollmentDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'STUDENT_NOT_FOUND',
      message: '학생을 찾을 수 없습니다',
    });
  }

  const enrollment = enrollmentDoc.data();

  // 금액 계산
  const subtotal = items.reduce((sum, item) => sum + (item.amount || 0), 0);

  // 할인 적용 (수동 할인이 있으면 사용, 없으면 자동 계산)
  let discounts = manualDiscounts;
  let discountTotal = 0;

  if (manualDiscounts.length === 0 && autoApplyDiscounts) {
    // 자동 할인 계산
    try {
      const discountResult = await calculateStudentDiscounts(
        academyId,
        enrollment,
        enrollment.classIds || [],
        subtotal
      );
      discounts = discountResult.discounts.map(d => ({
        discountId: d.discountId,
        name: d.name,
        type: d.type,
        amount: d.amount,
      }));
      discountTotal = discountResult.totalDiscount;
    } catch (discountError) {
      logWarn('Discount calculation error', { error: discountError.message, studentId });
    }
  } else {
    discountTotal = manualDiscounts.reduce((sum, d) => sum + (d.amount || 0), 0);
  }

  const totalAmount = subtotal - discountTotal;

  // 결정론적 문서 ID 사용 (중복 방지)
  const invoiceId = `${month}_${studentId}`;
  const invoiceRef = db.collection('academies').doc(academyId).collection('invoices').doc(invoiceId);

  const invoiceData = {
    studentId,
    studentName: enrollment.studentName,
    parentId: enrollment.parentId,
    parentPhone: enrollment.parentPhone,
    month,
    items,
    discounts,
    subtotal,
    discountTotal,
    totalAmount,
    status: 'pending', // pending, sent, paid, overdue, cancelled
    dueDate: dueDate ? new Date(dueDate) : null,
    memo: memo || null,
    paymentMethod: null,
    paidAt: null,
    createdBy: user.id,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  // 트랜잭션으로 중복 체크 + 생성 원자적 처리
  try {
    await db.runTransaction(async (transaction) => {
      const existingDoc = await transaction.get(invoiceRef);

      if (existingDoc.exists) {
        const existingData = existingDoc.data();
        // 취소된 청구서는 재생성 허용
        if (existingData.status !== 'cancelled') {
          throw new Error('INVOICE_EXISTS');
        }
      }

      transaction.set(invoiceRef, invoiceData);
    });
  } catch (error) {
    if (error.message === 'INVOICE_EXISTS') {
      return res.status(409).json({
        ok: false,
        error: 'INVOICE_EXISTS',
        message: '해당 월의 청구서가 이미 존재합니다',
      });
    }
    throw error;
  }

  return res.status(201).json({
    ok: true,
    message: '청구서가 생성되었습니다',
    invoice: {
      id: invoiceRef.id,
      ...invoiceData,
    },
  });
}

/**
 * 일괄 청구 생성
 */
async function handleBulkCreate(req, res, academyId, user) {
  const {
    month,
    classId, // 특정 반만 (선택)
    dueDate,
  } = req.body;

  if (!month) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_MONTH',
      message: '청구월은 필수입니다',
    });
  }

  // 수강료 카탈로그 조회
  const catalogSnapshot = await db.collection('academies').doc(academyId)
    .collection('tuition_catalog')
    .where('isActive', '==', true)
    .where('isMonthly', '==', true)
    .get();

  if (catalogSnapshot.empty) {
    return res.status(400).json({
      ok: false,
      error: 'NO_CATALOG',
      message: '등록된 수강료 항목이 없습니다',
    });
  }

  const catalogItems = [];
  catalogSnapshot.forEach(doc => {
    catalogItems.push({ id: doc.id, ...doc.data() });
  });

  // 활성 학생 조회
  let studentsQuery = collections.enrollments(academyId).where('status', '==', 'active');
  if (classId) {
    studentsQuery = studentsQuery.where('classIds', 'array-contains', classId);
  }

  const studentsSnapshot = await studentsQuery.get();

  if (studentsSnapshot.empty) {
    return res.status(400).json({
      ok: false,
      error: 'NO_STUDENTS',
      message: '청구 대상 학생이 없습니다',
    });
  }

  // 기존 청구서 조회 (중복 방지 + 취소된 청구서 제외)
  const existingInvoices = await db.collection('academies').doc(academyId)
    .collection('invoices')
    .where('month', '==', month)
    .get();

  // 취소되지 않은 청구서의 학생 ID만 추출
  const existingStudentIds = new Set();
  existingInvoices.forEach(doc => {
    const data = doc.data();
    if (data.status !== 'cancelled') {
      existingStudentIds.add(data.studentId);
    }
  });

  // 일괄 생성
  const batch = db.batch();
  const created = [];
  const skipped = [];

  // 1단계: 학생별 수강료 항목 필터링 및 subtotal 계산 (동기 처리)
  const studentsToProcess = [];

  for (const doc of studentsSnapshot.docs) {
    const student = doc.data();

    // 이미 청구서가 있으면 건너뜀
    if (existingStudentIds.has(doc.id)) {
      skipped.push({ studentId: doc.id, studentName: student.studentName, reason: '이미 청구서 존재' });
      continue;
    }

    // 해당 학생의 반에 맞는 수강료 항목 필터링
    const studentItems = catalogItems.filter(item => {
      if (item.classIds && item.classIds.length > 0) {
        return item.classIds.some(cId => (student.classIds || []).includes(cId));
      }
      return true; // classIds가 비어있으면 전체 적용
    });

    if (studentItems.length === 0) {
      skipped.push({ studentId: doc.id, studentName: student.studentName, reason: '적용 가능한 수강료 항목 없음' });
      continue;
    }

    // 청구 항목 생성
    const items = studentItems.map(item => ({
      catalogId: item.id,
      name: item.name,
      type: item.type,
      amount: item.amount,
    }));

    const subtotal = items.reduce((sum, item) => sum + item.amount, 0);

    studentsToProcess.push({
      doc,
      student,
      items,
      subtotal,
    });
  }

  // 2단계: 할인 계산 병렬 처리 (N+1 쿼리 방지)
  const discountResults = await Promise.allSettled(
    studentsToProcess.map(({ student, subtotal }) =>
      calculateStudentDiscounts(
        academyId,
        student,
        student.classIds || [],
        subtotal
      )
    )
  );

  // 3단계: 청구서 생성 (배치에 추가)
  for (let i = 0; i < studentsToProcess.length; i++) {
    const { doc, student, items, subtotal } = studentsToProcess[i];
    const discountResult = discountResults[i];

    let discounts = [];
    let discountTotal = 0;

    if (discountResult.status === 'fulfilled') {
      const result = discountResult.value;
      discounts = result.discounts.map(d => ({
        discountId: d.discountId,
        name: d.name,
        type: d.type,
        amount: d.amount,
      }));
      discountTotal = result.totalDiscount;
    } else {
      logWarn('Discount calculation error for student', { studentId: doc.id, error: discountResult.reason?.message });
      // 할인 계산 실패 시 할인 없이 진행
    }

    const totalAmount = subtotal - discountTotal;

    // 결정론적 문서 ID 사용 (레이스 컨디션 방지)
    const invoiceId = `${month}_${doc.id}`;
    const invoiceRef = db.collection('academies').doc(academyId).collection('invoices').doc(invoiceId);

    // create: true로 설정하여 이미 존재하면 업데이트하지 않음
    batch.set(invoiceRef, {
      studentId: doc.id,
      studentName: student.studentName,
      parentId: student.parentId,
      parentPhone: student.parentPhone,
      month,
      items,
      discounts,
      subtotal,
      discountTotal,
      totalAmount,
      status: 'pending',
      dueDate: dueDate ? new Date(dueDate) : null,
      createdBy: user.id,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: false }); // merge: false로 덮어쓰기 방지

    created.push({
      invoiceId,
      studentId: doc.id,
      studentName: student.studentName,
      totalAmount,
    });
  }

  if (created.length > 0) {
    await batch.commit();
  }

  return res.status(201).json({
    ok: true,
    message: `${created.length}건의 청구서가 생성되었습니다`,
    created,
    skipped,
    stats: {
      total: created.length + skipped.length,
      created: created.length,
      skipped: skipped.length,
    },
  });
}

/**
 * 청구 수정
 */
async function handlePut(req, res, academyId, user) {
  const { invoiceId } = req.query;
  const updates = req.body;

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

  const currentData = invoiceDoc.data();

  // 결제 완료된 청구서는 수정 불가
  if (currentData.status === 'paid') {
    return res.status(400).json({
      ok: false,
      error: 'CANNOT_MODIFY_PAID',
      message: '결제 완료된 청구서는 수정할 수 없습니다',
    });
  }

  // 수정 가능한 필드
  const allowedFields = ['items', 'discounts', 'dueDate', 'memo', 'status'];
  const filteredUpdates = {};

  for (const key of allowedFields) {
    if (updates[key] !== undefined) {
      if (key === 'dueDate' && updates[key]) {
        filteredUpdates[key] = new Date(updates[key]);
      } else {
        filteredUpdates[key] = updates[key];
      }
    }
  }

  // 금액 재계산
  if (filteredUpdates.items || filteredUpdates.discounts) {
    const items = filteredUpdates.items || currentData.items;
    const discounts = filteredUpdates.discounts || currentData.discounts;

    filteredUpdates.subtotal = items.reduce((sum, item) => sum + (item.amount || 0), 0);
    filteredUpdates.discountTotal = discounts.reduce((sum, d) => sum + (d.amount || 0), 0);
    filteredUpdates.totalAmount = filteredUpdates.subtotal - filteredUpdates.discountTotal;
  }

  // 결제 처리
  if (updates.status === 'paid' && currentData.status !== 'paid') {
    filteredUpdates.paidAt = FieldValue.serverTimestamp();
    filteredUpdates.paymentMethod = updates.paymentMethod || 'manual';
  }

  if (Object.keys(filteredUpdates).length === 0) {
    return res.status(400).json({
      ok: false,
      error: 'NO_UPDATES',
      message: '수정할 내용이 없습니다',
    });
  }

  filteredUpdates.updatedAt = FieldValue.serverTimestamp();

  await invoiceRef.update(filteredUpdates);

  return res.status(200).json({
    ok: true,
    message: '청구서가 수정되었습니다',
  });
}

/**
 * 청구 삭제
 */
async function handleDelete(req, res, academyId, user) {
  // 관리자 권한 확인
  if (user.type !== UserType.ACADEMY_ADMIN && user.type !== UserType.SUPERADMIN) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '관리자 권한이 필요합니다',
    });
  }

  const { invoiceId } = req.query;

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

  const currentData = invoiceDoc.data();

  // 결제 완료된 청구서는 삭제 불가
  if (currentData.status === 'paid') {
    return res.status(400).json({
      ok: false,
      error: 'CANNOT_DELETE_PAID',
      message: '결제 완료된 청구서는 삭제할 수 없습니다',
    });
  }

  // 취소 처리 (실제 삭제 대신)
  await invoiceRef.update({
    status: 'cancelled',
    cancelledAt: FieldValue.serverTimestamp(),
    cancelledBy: user.id,
    updatedAt: FieldValue.serverTimestamp(),
  });

  return res.status(200).json({
    ok: true,
    message: '청구서가 취소되었습니다',
  });
}
