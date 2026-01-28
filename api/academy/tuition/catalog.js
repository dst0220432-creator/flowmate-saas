/**
 * 수강료 카탈로그 API
 * /api/academy/tuition/catalog
 *
 * GET: 수강료 항목 목록 조회
 * POST: 수강료 항목 추가
 * PUT: 수강료 항목 수정
 * DELETE: 수강료 항목 삭제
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

  // 학원 관리자만 수정 가능, 조회는 스태프도 가능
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
        return handlePut(req, res, academyId, user);
      case 'DELETE':
        return handleDelete(req, res, academyId, user);
      default:
        return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
    }
  } catch (error) {
    logError('Tuition catalog error', error, { academyId });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * 수강료 항목 목록 조회
 */
async function handleGet(req, res, academyId) {
  const { itemId, type, isActive } = req.query;

  const catalogRef = db.collection('academies').doc(academyId).collection('tuition_catalog');

  // 특정 항목 조회
  if (itemId) {
    const itemDoc = await catalogRef.doc(itemId).get();
    if (!itemDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'NOT_FOUND',
        message: '수강료 항목을 찾을 수 없습니다',
      });
    }

    const data = itemDoc.data();
    return res.status(200).json({
      ok: true,
      item: {
        id: itemDoc.id,
        ...data,
        createdAt: data.createdAt?.toDate?.() || data.createdAt,
        updatedAt: data.updatedAt?.toDate?.() || data.updatedAt,
      },
    });
  }

  // 목록 조회
  let query = catalogRef.orderBy('sortOrder', 'asc');

  const snapshot = await query.get();
  let items = [];

  snapshot.forEach(doc => {
    const data = doc.data();

    // 필터링
    if (type && data.type !== type) return;
    if (isActive !== undefined && data.isActive !== (isActive === 'true')) return;

    items.push({
      id: doc.id,
      ...data,
      createdAt: data.createdAt?.toDate?.() || data.createdAt,
      updatedAt: data.updatedAt?.toDate?.() || data.updatedAt,
    });
  });

  // 할인 규칙도 함께 조회
  const discountsSnapshot = await db.collection('academies').doc(academyId)
    .collection('tuition_discounts').get();

  const discounts = [];
  discountsSnapshot.forEach(doc => {
    const data = doc.data();
    discounts.push({
      id: doc.id,
      ...data,
      createdAt: data.createdAt?.toDate?.() || data.createdAt,
    });
  });

  return res.status(200).json({
    ok: true,
    items,
    discounts,
    total: items.length,
  });
}

/**
 * 수강료 항목 추가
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
    name,
    type = 'tuition', // tuition: 수강료, material: 교재비, other: 기타
    amount,
    description,
    classIds = [], // 연결된 반 (비어있으면 전체 적용)
    isMonthly = true, // 월별 청구 여부
    sortOrder = 0,
  } = req.body;

  // 필수 필드 검증
  if (!name || amount === undefined) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_FIELDS',
      message: '항목명과 금액은 필수입니다',
    });
  }

  const catalogRef = db.collection('academies').doc(academyId).collection('tuition_catalog');

  // 중복 이름 확인
  const existing = await catalogRef.where('name', '==', name).get();
  if (!existing.empty) {
    return res.status(409).json({
      ok: false,
      error: 'NAME_EXISTS',
      message: '이미 존재하는 항목명입니다',
    });
  }

  const itemRef = catalogRef.doc();
  await itemRef.set({
    name,
    type,
    amount: parseInt(amount),
    description: description || null,
    classIds,
    isMonthly,
    isActive: true,
    sortOrder: parseInt(sortOrder),
    createdBy: user.id,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return res.status(201).json({
    ok: true,
    message: '수강료 항목이 추가되었습니다',
    item: {
      id: itemRef.id,
      name,
      type,
      amount: parseInt(amount),
    },
  });
}

/**
 * 수강료 항목 수정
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

  const { itemId } = req.query;
  const updates = req.body;

  if (!itemId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ITEM_ID',
      message: '항목 ID가 필요합니다',
    });
  }

  const itemRef = db.collection('academies').doc(academyId)
    .collection('tuition_catalog').doc(itemId);
  const itemDoc = await itemRef.get();

  if (!itemDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '수강료 항목을 찾을 수 없습니다',
    });
  }

  // 수정 가능한 필드
  const allowedFields = ['name', 'type', 'amount', 'description', 'classIds', 'isMonthly', 'isActive', 'sortOrder'];
  const filteredUpdates = {};

  for (const key of allowedFields) {
    if (updates[key] !== undefined) {
      filteredUpdates[key] = key === 'amount' || key === 'sortOrder'
        ? parseInt(updates[key])
        : updates[key];
    }
  }

  if (Object.keys(filteredUpdates).length === 0) {
    return res.status(400).json({
      ok: false,
      error: 'NO_UPDATES',
      message: '수정할 내용이 없습니다',
    });
  }

  filteredUpdates.updatedAt = FieldValue.serverTimestamp();

  await itemRef.update(filteredUpdates);

  return res.status(200).json({
    ok: true,
    message: '수강료 항목이 수정되었습니다',
  });
}

/**
 * 수강료 항목 삭제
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

  const { itemId } = req.query;

  if (!itemId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ITEM_ID',
      message: '항목 ID가 필요합니다',
    });
  }

  const itemRef = db.collection('academies').doc(academyId)
    .collection('tuition_catalog').doc(itemId);
  const itemDoc = await itemRef.get();

  if (!itemDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '수강료 항목을 찾을 수 없습니다',
    });
  }

  // 실제 삭제 대신 비활성화
  await itemRef.update({
    isActive: false,
    deletedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return res.status(200).json({
    ok: true,
    message: '수강료 항목이 삭제되었습니다',
  });
}
