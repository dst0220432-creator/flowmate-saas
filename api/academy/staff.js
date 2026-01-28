/**
 * 스태프(강사) 관리 API
 * /api/academy/staff
 *
 * GET: 스태프 목록/상세 조회
 * POST: 스태프 추가
 * PUT: 스태프 수정
 * DELETE: 스태프 삭제
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { verifyToken, hashPassword, generateTempPassword, UserType } from '../_core/auth.js';
import { sendAccountCreatedSMS } from '../_core/sms.js';
import { logAudit, logError } from '../_core/logger.js';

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

  // 학원 관리자만 접근 가능
  if (user.type !== UserType.ACADEMY_ADMIN && user.type !== UserType.SUPERADMIN) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '학원 관리자 권한이 필요합니다',
    });
  }

  // academyId 결정
  const academyId = req.query.academyId || user.academyId;
  if (!academyId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ACADEMY_ID',
      message: '학원 ID가 필요합니다',
    });
  }

  // 감사 로그용 요청 정보
  const auditContext = {
    userId: user.id,
    userType: user.type,
    academyId,
    ip: req.headers['x-forwarded-for'] || req.socket?.remoteAddress,
  };

  try {
    switch (req.method) {
      case 'GET':
        return handleGet(req, res, academyId);
      case 'POST':
        return handlePost(req, res, academyId, auditContext);
      case 'PUT':
        return handlePut(req, res, academyId, auditContext);
      case 'DELETE':
        return handleDelete(req, res, academyId, auditContext);
      default:
        return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
    }
  } catch (error) {
    logError('Staff API error', error, { academyId });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * 스태프 목록/상세 조회
 */
async function handleGet(req, res, academyId) {
  const { staffId, role } = req.query;

  // 특정 스태프 조회
  if (staffId) {
    const staffDoc = await collections.staff(academyId).doc(staffId).get();
    if (!staffDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'NOT_FOUND',
        message: '스태프를 찾을 수 없습니다',
      });
    }

    const data = staffDoc.data();
    return res.status(200).json({
      ok: true,
      staff: {
        id: staffDoc.id,
        ...data,
        createdAt: data.createdAt?.toDate?.() || data.createdAt,
        updatedAt: data.updatedAt?.toDate?.() || data.updatedAt,
      },
    });
  }

  // 스태프 목록 조회
  let query = collections.staff(academyId).where('status', '==', 'active');

  if (role) {
    query = query.where('role', '==', role);
  }

  const snapshot = await query.get();
  const staffList = [];

  snapshot.forEach(doc => {
    const data = doc.data();
    staffList.push({
      id: doc.id,
      ...data,
      createdAt: data.createdAt?.toDate?.() || data.createdAt,
      updatedAt: data.updatedAt?.toDate?.() || data.updatedAt,
    });
  });

  return res.status(200).json({
    ok: true,
    staff: staffList,
    total: staffList.length,
  });
}

/**
 * 스태프 추가
 */
async function handlePost(req, res, academyId, auditContext = {}) {
  const {
    name,
    email,
    phone,
    role = 'teacher',
    permissions = [],
    classIds = [],
    sendSms = true,
  } = req.body;

  // 필수 필드 검증
  if (!name || !email) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_FIELDS',
      message: '이름과 이메일은 필수입니다',
    });
  }

  // 이름 길이 검증
  const nameStr = String(name).trim();
  if (nameStr.length < 1 || nameStr.length > 50) {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_NAME',
      message: '이름은 1-50자 사이여야 합니다',
    });
  }

  // 이메일 형식 검증
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const emailStr = String(email).trim().toLowerCase();
  if (!emailRegex.test(emailStr) || emailStr.length > 100) {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_EMAIL',
      message: '유효한 이메일 형식이 아닙니다',
    });
  }

  // 전화번호 형식 검증 (선택)
  if (phone) {
    const phoneClean = String(phone).replace(/[^0-9]/g, '');
    if (phoneClean.length < 10 || phoneClean.length > 11) {
      return res.status(400).json({
        ok: false,
        error: 'INVALID_PHONE',
        message: '유효한 전화번호 형식이 아닙니다',
      });
    }
  }

  // 역할 검증
  const validRoles = ['academy_admin', 'teacher'];
  if (!validRoles.includes(role)) {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_ROLE',
      message: '올바른 역할을 선택해주세요',
    });
  }

  // 이메일 중복 확인
  const existingMapping = await collections.authMappings().doc(`email_${emailStr}`).get();
  if (existingMapping.exists) {
    return res.status(409).json({
      ok: false,
      error: 'EMAIL_ALREADY_EXISTS',
      message: '이미 사용 중인 이메일입니다',
    });
  }

  // 학원 정보 조회 (SMS용)
  const academyDoc = await collections.academy(academyId).get();
  const academyName = academyDoc.exists ? academyDoc.data().name : 'Flow Mate';

  // 트랜잭션으로 스태프 생성
  const batch = db.batch();

  // 1. 임시 비밀번호 생성
  const tempPassword = generateTempPassword();
  const { hash, salt } = hashPassword(tempPassword);

  // 2. users 컬렉션에 사용자 생성
  const userRef = collections.users().doc();
  const userId = userRef.id;

  const userType = role === 'academy_admin' ? UserType.ACADEMY_ADMIN : UserType.TEACHER;

  batch.set(userRef, {
    type: userType,
    academyId,
    email: emailStr,
    status: 'active',
    passwordHash: hash,
    passwordSalt: salt,
    isPasswordTemp: true,
    ...(role === 'teacher' && { teacherId: userId }),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    lastLoginAt: null,
  });

  // 3. 이메일 매핑 생성
  batch.set(collections.authMappings().doc(`email_${emailStr}`), {
    userId,
    type: userType,
    createdAt: FieldValue.serverTimestamp(),
  });

  // 4. 스태프 문서 생성
  const staffRef = collections.staff(academyId).doc(userId);
  batch.set(staffRef, {
    userId,
    name: nameStr,
    email: emailStr,
    phone: phone ? String(phone).replace(/[^0-9]/g, '') : null,
    role,
    permissions: role === 'academy_admin' ? ['all'] : permissions,
    classIds,
    status: 'active',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();

  // 감사 로그 기록
  await logAudit('staff_create', {
    ...auditContext,
    targetId: userId,
    targetType: 'staff',
    details: {
      staffName: nameStr,
      staffEmail: emailStr,
      staffRole: role,
    },
  });

  // SMS 발송 (선택적)
  if (sendSms && phone) {
    await sendAccountCreatedSMS(phone, emailStr, tempPassword, academyName);
  }

  return res.status(201).json({
    ok: true,
    message: '스태프가 추가되었습니다',
    staff: {
      id: userId,
      name: nameStr,
      email: emailStr,
      role,
    },
    tempPassword, // 화면에 표시용
  });
}

/**
 * 스태프 수정
 */
async function handlePut(req, res, academyId, auditContext = {}) {
  const { staffId } = req.query;
  const updates = req.body;

  if (!staffId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_STAFF_ID',
      message: '스태프 ID가 필요합니다',
    });
  }

  const staffRef = collections.staff(academyId).doc(staffId);
  const staffDoc = await staffRef.get();

  if (!staffDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '스태프를 찾을 수 없습니다',
    });
  }

  // 수정 가능한 필드
  const allowedFields = ['name', 'phone', 'permissions', 'classIds', 'status'];
  const filteredUpdates = {};

  for (const key of allowedFields) {
    if (updates[key] !== undefined) {
      filteredUpdates[key] = key === 'phone' && updates[key]
        ? updates[key].replace(/[^0-9]/g, '')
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

  await staffRef.update(filteredUpdates);

  // 상태 변경시 users 컬렉션도 업데이트
  if (filteredUpdates.status) {
    const staffData = staffDoc.data();
    await collections.users().doc(staffData.userId).update({
      status: filteredUpdates.status,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  // 감사 로그 기록
  await logAudit('staff_update', {
    ...auditContext,
    targetId: staffId,
    targetType: 'staff',
    details: {
      updatedFields: Object.keys(filteredUpdates).filter(k => k !== 'updatedAt'),
    },
  });

  return res.status(200).json({
    ok: true,
    message: '스태프 정보가 수정되었습니다',
  });
}

/**
 * 스태프 삭제 (비활성화)
 */
async function handleDelete(req, res, academyId, auditContext = {}) {
  const { staffId } = req.query;

  if (!staffId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_STAFF_ID',
      message: '스태프 ID가 필요합니다',
    });
  }

  const staffRef = collections.staff(academyId).doc(staffId);
  const staffDoc = await staffRef.get();

  if (!staffDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '스태프를 찾을 수 없습니다',
    });
  }

  const staffData = staffDoc.data();

  // 본인 삭제 방지
  if (staffData.role === 'academy_admin') {
    // 다른 관리자가 있는지 확인
    const otherAdmins = await collections.staff(academyId)
      .where('role', '==', 'academy_admin')
      .where('status', '==', 'active')
      .get();

    if (otherAdmins.size <= 1) {
      return res.status(400).json({
        ok: false,
        error: 'LAST_ADMIN',
        message: '마지막 관리자는 삭제할 수 없습니다',
      });
    }
  }

  // 비활성화 처리
  const batch = db.batch();

  batch.update(staffRef, {
    status: 'deleted',
    deletedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  batch.update(collections.users().doc(staffData.userId), {
    status: 'deleted',
    updatedAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();

  // 감사 로그 기록
  await logAudit('staff_delete', {
    ...auditContext,
    targetId: staffId,
    targetType: 'staff',
    details: {
      staffName: staffData.name,
      staffEmail: staffData.email,
      staffRole: staffData.role,
    },
  });

  return res.status(200).json({
    ok: true,
    message: '스태프가 삭제되었습니다',
  });
}
