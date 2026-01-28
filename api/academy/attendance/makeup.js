/**
 * 보강 관리 API
 * /api/academy/attendance/makeup
 *
 * GET: 보강 목록/상세 조회
 * POST: 보강 등록
 * PUT: 보강 수정
 * DELETE: 보강 삭제
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../../_core/firebase.js';
import { verifyToken, UserType } from '../../_core/auth.js';
import { logError } from '../../_core/logger.js';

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

  // 학원 관리자 또는 강사만 접근 가능
  if (![UserType.ACADEMY_ADMIN, UserType.TEACHER, UserType.SUPERADMIN].includes(user.type)) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '접근 권한이 없습니다',
    });
  }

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
        return handleGet(req, res, academyId);
      case 'POST':
        return handlePost(req, res, academyId, user);
      case 'PUT':
        return handlePut(req, res, academyId);
      case 'DELETE':
        return handleDelete(req, res, academyId);
      default:
        return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
    }
  } catch (error) {
    logError('Makeup API error', error, { academyId });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * 보강 목록/상세 조회
 */
async function handleGet(req, res, academyId) {
  const { makeupId, studentId, classId, status, startDate, endDate } = req.query;

  // 보강 컬렉션 참조
  const makeupRef = db.collection('academies').doc(academyId).collection('makeups');

  // 특정 보강 조회
  if (makeupId) {
    const makeupDoc = await makeupRef.doc(makeupId).get();
    if (!makeupDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'NOT_FOUND',
        message: '보강 정보를 찾을 수 없습니다',
      });
    }

    const data = makeupDoc.data();
    return res.status(200).json({
      ok: true,
      makeup: {
        id: makeupDoc.id,
        ...data,
        absenceDate: data.absenceDate?.toDate?.() || data.absenceDate,
        makeupDate: data.makeupDate?.toDate?.() || data.makeupDate,
        createdAt: data.createdAt?.toDate?.() || data.createdAt,
        updatedAt: data.updatedAt?.toDate?.() || data.updatedAt,
      },
    });
  }

  // 목록 조회
  let query = makeupRef.orderBy('createdAt', 'desc');

  if (studentId) {
    query = query.where('studentId', '==', studentId);
  }

  if (classId) {
    query = query.where('originalClassId', '==', classId);
  }

  if (status) {
    query = query.where('status', '==', status);
  }

  const snapshot = await query.limit(100).get();
  const makeups = [];

  snapshot.forEach(doc => {
    const data = doc.data();

    // 날짜 필터링
    if (startDate || endDate) {
      const absenceDate = data.absenceDate?.toDate?.() || new Date(data.absenceDate);
      if (startDate && absenceDate < new Date(startDate)) return;
      if (endDate && absenceDate > new Date(endDate)) return;
    }

    makeups.push({
      id: doc.id,
      ...data,
      absenceDate: data.absenceDate?.toDate?.() || data.absenceDate,
      makeupDate: data.makeupDate?.toDate?.() || data.makeupDate,
      createdAt: data.createdAt?.toDate?.() || data.createdAt,
      updatedAt: data.updatedAt?.toDate?.() || data.updatedAt,
    });
  });

  return res.status(200).json({
    ok: true,
    makeups,
    total: makeups.length,
  });
}

/**
 * 보강 등록
 */
async function handlePost(req, res, academyId, user) {
  const {
    studentId,
    studentName,
    originalClassId,
    originalClassName,
    absenceDate,
    absenceReason,
    makeupClassId,
    makeupClassName,
    makeupDate,
    memo,
  } = req.body;

  // 필수 필드 검증
  if (!studentId || !originalClassId || !absenceDate) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_FIELDS',
      message: '학생, 원 반, 결석일은 필수입니다',
    });
  }

  // 학생 확인
  const enrollmentDoc = await collections.enrollments(academyId).doc(studentId).get();
  if (!enrollmentDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'STUDENT_NOT_FOUND',
      message: '학생을 찾을 수 없습니다',
    });
  }

  const enrollment = enrollmentDoc.data();

  // 보강 문서 생성
  const makeupRef = db.collection('academies').doc(academyId).collection('makeups').doc();

  const makeupData = {
    studentId,
    studentName: studentName || enrollment.studentName,
    originalClassId,
    originalClassName: originalClassName || null,
    absenceDate: new Date(absenceDate),
    absenceReason: absenceReason || null,
    makeupClassId: makeupClassId || null,
    makeupClassName: makeupClassName || null,
    makeupDate: makeupDate ? new Date(makeupDate) : null,
    status: makeupDate ? 'scheduled' : 'pending', // pending: 미배정, scheduled: 배정됨, completed: 완료, cancelled: 취소
    memo: memo || null,
    createdBy: user.id,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  await makeupRef.set(makeupData);

  return res.status(201).json({
    ok: true,
    message: '보강이 등록되었습니다',
    makeup: {
      id: makeupRef.id,
      ...makeupData,
    },
  });
}

/**
 * 보강 수정
 */
async function handlePut(req, res, academyId) {
  const { makeupId } = req.query;
  const updates = req.body;

  if (!makeupId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_MAKEUP_ID',
      message: '보강 ID가 필요합니다',
    });
  }

  const makeupRef = db.collection('academies').doc(academyId).collection('makeups').doc(makeupId);
  const makeupDoc = await makeupRef.get();

  if (!makeupDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '보강 정보를 찾을 수 없습니다',
    });
  }

  // 수정 가능한 필드
  const allowedFields = [
    'makeupClassId', 'makeupClassName', 'makeupDate',
    'status', 'memo', 'absenceReason',
  ];
  const filteredUpdates = {};

  for (const key of allowedFields) {
    if (updates[key] !== undefined) {
      if (key === 'makeupDate' && updates[key]) {
        filteredUpdates[key] = new Date(updates[key]);
      } else {
        filteredUpdates[key] = updates[key];
      }
    }
  }

  // 보강일 배정 시 상태 자동 변경
  if (filteredUpdates.makeupDate && !filteredUpdates.status) {
    filteredUpdates.status = 'scheduled';
  }

  if (Object.keys(filteredUpdates).length === 0) {
    return res.status(400).json({
      ok: false,
      error: 'NO_UPDATES',
      message: '수정할 내용이 없습니다',
    });
  }

  filteredUpdates.updatedAt = FieldValue.serverTimestamp();

  await makeupRef.update(filteredUpdates);

  return res.status(200).json({
    ok: true,
    message: '보강 정보가 수정되었습니다',
  });
}

/**
 * 보강 삭제
 */
async function handleDelete(req, res, academyId) {
  const { makeupId } = req.query;

  if (!makeupId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_MAKEUP_ID',
      message: '보강 ID가 필요합니다',
    });
  }

  const makeupRef = db.collection('academies').doc(academyId).collection('makeups').doc(makeupId);
  const makeupDoc = await makeupRef.get();

  if (!makeupDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '보강 정보를 찾을 수 없습니다',
    });
  }

  // 완료된 보강은 삭제 대신 취소 처리
  const makeupData = makeupDoc.data();
  if (makeupData.status === 'completed') {
    return res.status(400).json({
      ok: false,
      error: 'CANNOT_DELETE_COMPLETED',
      message: '완료된 보강은 삭제할 수 없습니다',
    });
  }

  await makeupRef.delete();

  return res.status(200).json({
    ok: true,
    message: '보강이 삭제되었습니다',
  });
}
