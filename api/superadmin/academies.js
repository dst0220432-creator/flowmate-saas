/**
 * 슈퍼관리자 - 학원 관리 API
 * /api/superadmin/academies
 *
 * GET: 학원 목록 조회
 * POST: 학원 생성
 * PUT: 학원 수정
 * DELETE: 학원 삭제
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { verifyToken, createUser, hashPassword, generateTempPassword, UserType } from '../_core/auth.js';
import { getAcademyByCode } from '../_core/firestore.js';
import { logError } from '../_core/logger.js';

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

  // 슈퍼관리자 권한 확인
  if (authResult.user.type !== UserType.SUPERADMIN) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '슈퍼관리자 권한이 필요합니다',
    });
  }

  try {
    switch (req.method) {
      case 'GET':
        return handleGet(req, res);
      case 'POST':
        return handlePost(req, res);
      case 'PUT':
        return handlePut(req, res);
      case 'DELETE':
        return handleDelete(req, res);
      default:
        return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
    }
  } catch (error) {
    logError('Superadmin academies error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * 학원 목록 조회
 */
async function handleGet(req, res) {
  const { academyId, page = 1, limit = 20 } = req.query;

  // 특정 학원 조회
  if (academyId) {
    const academyDoc = await collections.academy(academyId).get();
    if (!academyDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'NOT_FOUND',
        message: '학원을 찾을 수 없습니다',
      });
    }

    const data = academyDoc.data();
    return res.status(200).json({
      ok: true,
      academy: {
        id: academyDoc.id,
        ...data,
        createdAt: data.createdAt?.toDate?.() || data.createdAt,
        updatedAt: data.updatedAt?.toDate?.() || data.updatedAt,
      },
    });
  }

  // 전체 학원 목록 조회
  const academiesRef = collections.academies()
    .orderBy('createdAt', 'desc')
    .limit(parseInt(limit));

  const snapshot = await academiesRef.get();
  const academies = [];

  snapshot.forEach(doc => {
    const data = doc.data();
    academies.push({
      id: doc.id,
      ...data,
      createdAt: data.createdAt?.toDate?.() || data.createdAt,
      updatedAt: data.updatedAt?.toDate?.() || data.updatedAt,
    });
  });

  // 통계 조회
  const statsPromises = academies.map(async (academy) => {
    const [enrollments, staff] = await Promise.all([
      collections.enrollments(academy.id).where('status', '==', 'active').get(),
      collections.staff(academy.id).where('status', '==', 'active').get(),
    ]);
    return {
      academyId: academy.id,
      studentCount: enrollments.size,
      staffCount: staff.size,
    };
  });

  const stats = await Promise.all(statsPromises);
  const statsMap = Object.fromEntries(stats.map(s => [s.academyId, s]));

  const enrichedAcademies = academies.map(a => ({
    ...a,
    stats: statsMap[a.id] || { studentCount: 0, staffCount: 0 },
  }));

  return res.status(200).json({
    ok: true,
    academies: enrichedAcademies,
    total: enrichedAcademies.length,
  });
}

/**
 * 학원 생성
 */
async function handlePost(req, res) {
  const {
    name,
    code,
    phone,
    address,
    adminEmail,
    adminName,
    subscription = {},
  } = req.body;

  // 필수 필드 검증
  if (!name || !code || !adminEmail) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_FIELDS',
      message: '학원명, 학원코드, 관리자 이메일은 필수입니다',
    });
  }

  // 학원코드 형식 검증 (대문자 알파벳 2-10자)
  const codeUpper = code.toUpperCase();
  if (!/^[A-Z]{2,10}$/.test(codeUpper)) {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_CODE_FORMAT',
      message: '학원코드는 2-10자 영문 대문자만 가능합니다',
    });
  }

  // 학원코드 중복 확인
  const existingAcademy = await getAcademyByCode(codeUpper);
  if (existingAcademy) {
    return res.status(409).json({
      ok: false,
      error: 'CODE_ALREADY_EXISTS',
      message: '이미 사용 중인 학원코드입니다',
    });
  }

  // 관리자 이메일 중복 확인
  const existingAdmin = await collections.authMappings().doc(`email_${adminEmail.toLowerCase()}`).get();
  if (existingAdmin.exists) {
    return res.status(409).json({
      ok: false,
      error: 'EMAIL_ALREADY_EXISTS',
      message: '이미 사용 중인 이메일입니다',
    });
  }

  // 트랜잭션으로 학원 + 관리자 생성
  const batch = db.batch();

  // 1. 학원 생성
  const academyRef = collections.academies().doc();
  const academyId = academyRef.id;

  batch.set(academyRef, {
    name,
    code: codeUpper,
    phone: phone || null,
    address: address || null,
    subscription: {
      plan: subscription.plan || 'basic',
      maxStudents: subscription.maxStudents || 50,
      expiresAt: subscription.expiresAt || null,
      credits: subscription.credits || 100,
    },
    branding: {
      primaryColor: '#667eea',
      logo: null,
    },
    settings: {
      attendanceSmsEnabled: true,
      autoGraduationEnabled: false,
    },
    status: 'active',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  // 2. 관리자 계정 생성
  const tempPassword = generateTempPassword();
  const { hash, salt } = hashPassword(tempPassword);

  const adminUserRef = collections.users().doc();
  batch.set(adminUserRef, {
    type: UserType.ACADEMY_ADMIN,
    academyId,
    email: adminEmail.toLowerCase(),
    status: 'active',
    passwordHash: hash,
    passwordSalt: salt,
    isPasswordTemp: true,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    lastLoginAt: null,
  });

  // 3. 이메일 매핑
  batch.set(collections.authMappings().doc(`email_${adminEmail.toLowerCase()}`), {
    userId: adminUserRef.id,
    type: UserType.ACADEMY_ADMIN,
    createdAt: FieldValue.serverTimestamp(),
  });

  // 4. 스태프 문서 생성
  const staffRef = collections.staff(academyId).doc(adminUserRef.id);
  batch.set(staffRef, {
    userId: adminUserRef.id,
    name: adminName || '관리자',
    email: adminEmail.toLowerCase(),
    phone: null,
    role: 'academy_admin',
    permissions: ['all'],
    classIds: [],
    status: 'active',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();

  return res.status(201).json({
    ok: true,
    message: '학원이 생성되었습니다',
    academy: {
      id: academyId,
      name,
      code: codeUpper,
    },
    admin: {
      email: adminEmail,
      tempPassword,
    },
  });
}

/**
 * 학원 수정
 */
async function handlePut(req, res) {
  const { academyId } = req.query;
  const updates = req.body;

  if (!academyId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ACADEMY_ID',
      message: '학원 ID가 필요합니다',
    });
  }

  const academyRef = collections.academy(academyId);
  const academyDoc = await academyRef.get();

  if (!academyDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '학원을 찾을 수 없습니다',
    });
  }

  // 수정 가능한 필드만 필터링
  const allowedFields = ['name', 'phone', 'address', 'subscription', 'branding', 'settings', 'status'];
  const filteredUpdates = {};

  for (const key of allowedFields) {
    if (updates[key] !== undefined) {
      filteredUpdates[key] = updates[key];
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

  await academyRef.update(filteredUpdates);

  return res.status(200).json({
    ok: true,
    message: '학원 정보가 수정되었습니다',
  });
}

/**
 * 학원 삭제 (비활성화)
 */
async function handleDelete(req, res) {
  const { academyId } = req.query;

  if (!academyId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ACADEMY_ID',
      message: '학원 ID가 필요합니다',
    });
  }

  const academyRef = collections.academy(academyId);
  const academyDoc = await academyRef.get();

  if (!academyDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '학원을 찾을 수 없습니다',
    });
  }

  // 실제 삭제 대신 비활성화
  await academyRef.update({
    status: 'deleted',
    deletedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return res.status(200).json({
    ok: true,
    message: '학원이 삭제되었습니다',
  });
}
