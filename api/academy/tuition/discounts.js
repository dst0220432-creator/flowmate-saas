/**
 * 할인 규칙 관리 API
 * /api/academy/tuition/discounts
 *
 * GET: 할인 규칙 목록 조회
 * POST: 할인 규칙 추가
 * PUT: 할인 규칙 수정
 * DELETE: 할인 규칙 삭제
 *
 * 할인 유형:
 * - sibling: 형제/자매 할인 (같은 학원에 등록된 형제)
 * - multi_class: 다반 수강 할인 (여러 반 동시 수강)
 * - early_bird: 조기등록 할인
 * - loyalty: 장기 등록 할인
 * - fixed: 고정 금액 할인
 * - percent: 비율 할인
 * - scholarship: 장학금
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
    logError('Tuition discounts error', error, { academyId });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * 할인 규칙 목록 조회
 */
async function handleGet(req, res, academyId) {
  const { discountId, type, isActive } = req.query;

  const discountsRef = db.collection('academies').doc(academyId).collection('tuition_discounts');

  // 특정 할인 조회
  if (discountId) {
    const discountDoc = await discountsRef.doc(discountId).get();
    if (!discountDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'NOT_FOUND',
        message: '할인 규칙을 찾을 수 없습니다',
      });
    }

    const data = discountDoc.data();
    return res.status(200).json({
      ok: true,
      discount: {
        id: discountDoc.id,
        ...data,
        createdAt: data.createdAt?.toDate?.() || data.createdAt,
        updatedAt: data.updatedAt?.toDate?.() || data.updatedAt,
      },
    });
  }

  // 목록 조회
  const snapshot = await discountsRef.get();
  let discounts = [];

  snapshot.forEach(doc => {
    const data = doc.data();

    // 필터링
    if (type && data.type !== type) return;
    if (isActive !== undefined && data.isActive !== (isActive === 'true')) return;

    discounts.push({
      id: doc.id,
      ...data,
      createdAt: data.createdAt?.toDate?.() || data.createdAt,
      updatedAt: data.updatedAt?.toDate?.() || data.updatedAt,
    });
  });

  // 정렬 (우선순위 > 이름)
  discounts.sort((a, b) => {
    if (a.priority !== b.priority) return (a.priority || 0) - (b.priority || 0);
    return (a.name || '').localeCompare(b.name || '');
  });

  return res.status(200).json({
    ok: true,
    discounts,
    total: discounts.length,
  });
}

/**
 * 할인 규칙 추가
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
    type, // sibling, multi_class, early_bird, loyalty, fixed, percent, scholarship
    discountType = 'fixed', // fixed: 고정금액, percent: 비율
    amount = 0, // 할인 금액 (fixed) 또는 비율 (percent, 0-100)
    description,
    conditions = {}, // 조건 설정
    priority = 0, // 우선순위 (낮을수록 먼저 적용)
    isStackable = false, // 다른 할인과 중복 가능 여부
    maxDiscount, // 최대 할인 금액 (percent일 때)
    validFrom, // 유효 시작일
    validTo, // 유효 종료일
  } = req.body;

  // 필수 필드 검증
  if (!name || !type) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_FIELDS',
      message: '할인명과 유형은 필수입니다',
    });
  }

  // 유효한 할인 유형인지 확인
  const validTypes = ['sibling', 'multi_class', 'early_bird', 'loyalty', 'fixed', 'percent', 'scholarship'];
  if (!validTypes.includes(type)) {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_TYPE',
      message: '유효하지 않은 할인 유형입니다',
    });
  }

  const discountRef = db.collection('academies').doc(academyId).collection('tuition_discounts').doc();

  const discountData = {
    name,
    type,
    discountType,
    amount: parseFloat(amount),
    description: description || null,
    conditions,
    priority: parseInt(priority),
    isStackable,
    maxDiscount: maxDiscount ? parseFloat(maxDiscount) : null,
    validFrom: validFrom ? new Date(validFrom) : null,
    validTo: validTo ? new Date(validTo) : null,
    isActive: true,
    createdBy: user.id,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  await discountRef.set(discountData);

  return res.status(201).json({
    ok: true,
    message: '할인 규칙이 추가되었습니다',
    discount: {
      id: discountRef.id,
      ...discountData,
    },
  });
}

/**
 * 할인 규칙 수정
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

  const { discountId } = req.query;
  const updates = req.body;

  if (!discountId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_DISCOUNT_ID',
      message: '할인 ID가 필요합니다',
    });
  }

  const discountRef = db.collection('academies').doc(academyId)
    .collection('tuition_discounts').doc(discountId);
  const discountDoc = await discountRef.get();

  if (!discountDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '할인 규칙을 찾을 수 없습니다',
    });
  }

  // 수정 가능한 필드
  const allowedFields = [
    'name', 'type', 'discountType', 'amount', 'description',
    'conditions', 'priority', 'isStackable', 'maxDiscount',
    'validFrom', 'validTo', 'isActive'
  ];
  const filteredUpdates = {};

  for (const key of allowedFields) {
    if (updates[key] !== undefined) {
      if (key === 'amount' || key === 'maxDiscount') {
        filteredUpdates[key] = updates[key] ? parseFloat(updates[key]) : null;
      } else if (key === 'priority') {
        filteredUpdates[key] = parseInt(updates[key]);
      } else if (key === 'validFrom' || key === 'validTo') {
        filteredUpdates[key] = updates[key] ? new Date(updates[key]) : null;
      } else {
        filteredUpdates[key] = updates[key];
      }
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
  filteredUpdates.updatedBy = user.id;

  await discountRef.update(filteredUpdates);

  return res.status(200).json({
    ok: true,
    message: '할인 규칙이 수정되었습니다',
  });
}

/**
 * 할인 규칙 삭제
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

  const { discountId } = req.query;

  if (!discountId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_DISCOUNT_ID',
      message: '할인 ID가 필요합니다',
    });
  }

  const discountRef = db.collection('academies').doc(academyId)
    .collection('tuition_discounts').doc(discountId);
  const discountDoc = await discountRef.get();

  if (!discountDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '할인 규칙을 찾을 수 없습니다',
    });
  }

  // 실제 삭제 대신 비활성화
  await discountRef.update({
    isActive: false,
    deletedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    deletedBy: user.id,
  });

  return res.status(200).json({
    ok: true,
    message: '할인 규칙이 삭제되었습니다',
  });
}

/**
 * 학생에게 적용 가능한 할인 계산 (유틸리티 함수)
 * 다른 모듈에서 import하여 사용
 */
export async function calculateStudentDiscounts(academyId, studentData, classIds, totalAmount) {
  const discountsRef = db.collection('academies').doc(academyId).collection('tuition_discounts');
  const snapshot = await discountsRef.where('isActive', '==', true).get();

  if (snapshot.empty) {
    return { discounts: [], totalDiscount: 0 };
  }

  const now = new Date();
  const applicableDiscounts = [];

  for (const doc of snapshot.docs) {
    const discount = { id: doc.id, ...doc.data() };

    // 유효기간 확인
    if (discount.validFrom && new Date(discount.validFrom) > now) continue;
    if (discount.validTo && new Date(discount.validTo) < now) continue;

    // 타입별 조건 확인
    let isApplicable = false;
    let calculatedAmount = 0;

    switch (discount.type) {
      case 'sibling':
        // 형제 할인: 학생의 discountIds에 sibling이 있는지 확인
        if (studentData.discountIds?.includes(doc.id) ||
            studentData.discountIds?.includes('sibling')) {
          isApplicable = true;
        }
        break;

      case 'multi_class':
        // 다반 수강 할인: 등록된 반이 2개 이상
        if (classIds && classIds.length >= 2) {
          isApplicable = true;
        }
        break;

      case 'early_bird':
        // 조기 등록 할인: conditions.enrolledBefore 이전 등록
        if (discount.conditions?.enrolledBefore && studentData.enrolledAt) {
          const enrolledDate = studentData.enrolledAt?.toDate?.() || new Date(studentData.enrolledAt);
          const beforeDate = new Date(discount.conditions.enrolledBefore);
          if (enrolledDate <= beforeDate) {
            isApplicable = true;
          }
        }
        break;

      case 'loyalty':
        // 장기 등록 할인: conditions.minMonths 이상 등록
        if (discount.conditions?.minMonths && studentData.enrolledAt) {
          const enrolledDate = studentData.enrolledAt?.toDate?.() || new Date(studentData.enrolledAt);
          const monthsDiff = (now.getFullYear() - enrolledDate.getFullYear()) * 12 +
                           (now.getMonth() - enrolledDate.getMonth());
          if (monthsDiff >= discount.conditions.minMonths) {
            isApplicable = true;
          }
        }
        break;

      case 'fixed':
      case 'percent':
      case 'scholarship':
        // 직접 지정: 학생의 discountIds에 포함되어 있는지 확인
        if (studentData.discountIds?.includes(doc.id)) {
          isApplicable = true;
        }
        break;
    }

    if (isApplicable) {
      // 할인 금액 계산
      if (discount.discountType === 'percent') {
        calculatedAmount = Math.round(totalAmount * (discount.amount / 100));
        // 최대 할인 금액 제한
        if (discount.maxDiscount && calculatedAmount > discount.maxDiscount) {
          calculatedAmount = discount.maxDiscount;
        }
      } else {
        calculatedAmount = discount.amount;
      }

      applicableDiscounts.push({
        discountId: doc.id,
        name: discount.name,
        type: discount.type,
        discountType: discount.discountType,
        amount: calculatedAmount,
        priority: discount.priority || 0,
        isStackable: discount.isStackable || false,
      });
    }
  }

  // 우선순위 정렬
  applicableDiscounts.sort((a, b) => a.priority - b.priority);

  // 중복 적용 가능 여부에 따라 할인 계산
  let totalDiscount = 0;
  const appliedDiscounts = [];
  let hasNonStackable = false;

  for (const discount of applicableDiscounts) {
    if (hasNonStackable && !discount.isStackable) continue;

    appliedDiscounts.push(discount);
    totalDiscount += discount.amount;

    if (!discount.isStackable) {
      hasNonStackable = true;
    }
  }

  // 할인이 원금을 초과하지 않도록
  if (totalDiscount > totalAmount) {
    totalDiscount = totalAmount;
  }

  return {
    discounts: appliedDiscounts,
    totalDiscount,
  };
}
