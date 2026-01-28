/**
 * 학습자료 관리 API
 * GET /api/academy/materials - 자료 목록 조회
 * POST /api/academy/materials - 자료 등록
 * PATCH /api/academy/materials - 자료 수정
 * DELETE /api/academy/materials?id=... - 자료 삭제
 *
 * 교재, 문제집, 참고자료 등 학습 자료 관리
 */
import { db, collections, FieldValue, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, getTeacherClassIds } from '../_core/auth.js';
import { logError, logInfo } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!isFirebaseInitialized()) {
    return res.status(500).json({ ok: false, error: 'SERVER_CONFIG_ERROR' });
  }

  // 인증 확인
  const auth = await verifyToken(req);
  if (!auth.ok) {
    return res.status(401).json({ ok: false, error: 'UNAUTHORIZED' });
  }

  const user = auth.user;
  if (!['superadmin', 'academy_admin', 'teacher'].includes(user.type)) {
    return res.status(403).json({ ok: false, error: 'NOT_AUTHORIZED' });
  }

  const academyId = user.academyId;
  if (!academyId && user.type !== 'superadmin') {
    return res.status(400).json({ ok: false, error: 'NO_ACADEMY_ID' });
  }

  // 강사의 담당 반 목록 조회
  const allowedClassIds = await getTeacherClassIds(user);
  const isAdmin = allowedClassIds === null;

  try {
    switch (req.method) {
      case 'GET':
        return handleGet(req, res, academyId, isAdmin, allowedClassIds);
      case 'POST':
        return handlePost(req, res, academyId, user, isAdmin);
      case 'PATCH':
        return handlePatch(req, res, academyId, user, isAdmin, allowedClassIds);
      case 'DELETE':
        return handleDelete(req, res, academyId, isAdmin);
      default:
        return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
    }
  } catch (error) {
    logError('Materials API error', error);
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}

/**
 * 자료 목록 조회
 */
async function handleGet(req, res, academyId, isAdmin, allowedClassIds) {
  const { category, classId, page = 1, limit = 20 } = req.query;

  let query = db.collection('academies').doc(academyId).collection('materials');

  // 카테고리 필터
  if (category) {
    query = query.where('category', '==', category);
  }

  // 반 필터
  if (classId) {
    query = query.where('classIds', 'array-contains', classId);
  }

  // 최신순 정렬
  query = query.orderBy('createdAt', 'desc');

  const snapshot = await query.limit(parseInt(limit)).get();

  let materials = snapshot.docs.map(doc => ({
    id: doc.id,
    ...doc.data(),
    createdAt: doc.data().createdAt?.toDate?.()?.toISOString() || null,
    updatedAt: doc.data().updatedAt?.toDate?.()?.toISOString() || null,
  }));

  // 강사는 담당 반 자료 + 전체 공개 자료만
  if (!isAdmin && allowedClassIds) {
    materials = materials.filter(m => {
      if (m.isPublic) return true;
      if (!m.classIds || m.classIds.length === 0) return true;
      return m.classIds.some(cid => allowedClassIds.includes(cid));
    });
  }

  return res.status(200).json({
    ok: true,
    materials,
    pagination: {
      page: parseInt(page),
      limit: parseInt(limit),
      hasMore: snapshot.docs.length === parseInt(limit),
    },
  });
}

/**
 * 자료 등록
 */
async function handlePost(req, res, academyId, user, isAdmin) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  const {
    title,
    description,
    category = 'general', // general, textbook, worksheet, reference, video
    classIds = [],
    fileUrl,
    fileName,
    fileSize,
    fileType,
    isPublic = false,
    tags = [],
  } = body;

  if (!title) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_TITLE',
      message: '자료 제목을 입력해주세요',
    });
  }

  const validCategories = ['general', 'textbook', 'worksheet', 'reference', 'video', 'audio', 'link'];
  if (!validCategories.includes(category)) {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_CATEGORY',
      message: `카테고리는 ${validCategories.join(', ')} 중 하나여야 합니다`,
    });
  }

  const materialRef = db.collection('academies').doc(academyId).collection('materials').doc();

  const materialData = {
    title,
    description: description || '',
    category,
    classIds: isAdmin ? classIds : [], // 강사는 전체 공개로만 등록
    fileUrl: fileUrl || null,
    fileName: fileName || null,
    fileSize: fileSize || null,
    fileType: fileType || null,
    isPublic: isAdmin ? isPublic : true,
    tags,
    uploadedBy: user.id,
    uploadedByName: user.name || user.email || '',
    downloadCount: 0,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  await materialRef.set(materialData);

  logInfo('Material created', { academyId, materialId: materialRef.id, title });

  return res.status(201).json({
    ok: true,
    materialId: materialRef.id,
    message: '자료가 등록되었습니다',
  });
}

/**
 * 자료 수정
 */
async function handlePatch(req, res, academyId, user, isAdmin, allowedClassIds) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  const { id, ...updates } = body;

  if (!id) {
    return res.status(400).json({ ok: false, error: 'MISSING_ID' });
  }

  const materialRef = db.collection('academies').doc(academyId).collection('materials').doc(id);
  const materialDoc = await materialRef.get();

  if (!materialDoc.exists) {
    return res.status(404).json({ ok: false, error: 'MATERIAL_NOT_FOUND' });
  }

  const materialData = materialDoc.data();

  // 권한 확인: 본인이 업로드한 자료 또는 관리자
  if (!isAdmin && materialData.uploadedBy !== user.id) {
    return res.status(403).json({
      ok: false,
      error: 'NOT_AUTHORIZED',
      message: '본인이 업로드한 자료만 수정할 수 있습니다',
    });
  }

  // 허용된 필드만 업데이트
  const allowedFields = ['title', 'description', 'category', 'classIds', 'isPublic', 'tags', 'fileUrl', 'fileName'];
  const updateData = { updatedAt: FieldValue.serverTimestamp() };

  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      // 강사는 classIds, isPublic 수정 불가
      if (!isAdmin && ['classIds', 'isPublic'].includes(field)) continue;
      updateData[field] = updates[field];
    }
  }

  await materialRef.update(updateData);

  return res.status(200).json({ ok: true, message: '자료가 수정되었습니다' });
}

/**
 * 자료 삭제
 */
async function handleDelete(req, res, academyId, isAdmin) {
  if (!isAdmin) {
    return res.status(403).json({
      ok: false,
      error: 'ADMIN_ONLY',
      message: '관리자만 자료를 삭제할 수 있습니다',
    });
  }

  const id = req.query?.id || req.body?.id;

  if (!id) {
    return res.status(400).json({ ok: false, error: 'MISSING_ID' });
  }

  const materialRef = db.collection('academies').doc(academyId).collection('materials').doc(id);
  const materialDoc = await materialRef.get();

  if (!materialDoc.exists) {
    return res.status(404).json({ ok: false, error: 'MATERIAL_NOT_FOUND' });
  }

  await materialRef.delete();

  logInfo('Material deleted', { academyId, materialId: id });

  return res.status(200).json({ ok: true, message: '자료가 삭제되었습니다' });
}
