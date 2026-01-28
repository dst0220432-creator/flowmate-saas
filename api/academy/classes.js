/**
 * 반 관리 API
 * GET /api/academy/classes - 반 목록 조회
 * POST /api/academy/classes - 반 생성 (관리자만)
 * PATCH /api/academy/classes - 반 수정 (관리자만, 강사는 담당반만)
 * DELETE /api/academy/classes?id=... - 반 삭제 (관리자만)
 */
import { db, collections, FieldValue, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, getTeacherClassIds, canAccessClass, UserType } from '../_core/auth.js';
import { isValidDocumentId, isValidTime, isValidAmount } from '../_core/validation.js';
import { logAudit, logError } from '../_core/logger.js';
import { CLASS, TIME } from '../_core/constants.js';

/**
 * 강사의 classIds 배열 업데이트
 * @param {string} academyId - 학원 ID
 * @param {string} teacherId - 강사 ID
 * @param {string} classId - 반 ID
 * @param {string} action - 'add' 또는 'remove'
 */
async function updateTeacherClassIds(academyId, teacherId, classId, action) {
  if (!teacherId || !classId) return;

  try {
    const teacherRef = collections.staff(academyId).doc(teacherId);
    const teacherDoc = await teacherRef.get();

    if (!teacherDoc.exists) return;

    if (action === 'add') {
      await teacherRef.update({
        classIds: FieldValue.arrayUnion(classId),
        updatedAt: FieldValue.serverTimestamp()
      });
    } else if (action === 'remove') {
      await teacherRef.update({
        classIds: FieldValue.arrayRemove(classId),
        updatedAt: FieldValue.serverTimestamp()
      });
    }
  } catch (error) {
    logError('Failed to update teacher classIds', error, { academyId, teacherId, classId, action });
  }
}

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
    return res.status(401).json({ ok: false, error: auth.error || 'UNAUTHORIZED' });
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
  const isAdmin = allowedClassIds === null; // null = 관리자 (제한 없음)

  try {
    if (req.method === 'GET') {
      // 반 목록 조회 (인덱스 불필요하도록 메모리 정렬)
      const classesSnap = await collections.classes(academyId)
        .where('isActive', '==', true)
        .get();

      let classes = classesSnap.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));

      // 강사는 담당 반만 조회
      if (!isAdmin && allowedClassIds.length > 0) {
        classes = classes.filter(c => allowedClassIds.includes(c.id));
      } else if (!isAdmin && allowedClassIds.length === 0) {
        classes = []; // 담당 반이 없는 강사
      }

      // 이름순 정렬 (메모리)
      classes.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));

      return res.status(200).json({ ok: true, classes, isAdmin });
    }

    if (req.method === 'POST') {
      // 반 생성 (관리자만)
      if (!isAdmin) {
        return res.status(403).json({ ok: false, error: 'ADMIN_ONLY', message: '관리자만 반을 생성할 수 있습니다' });
      }

      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { body = {}; }
      }

      const { name, days, startTime, endTime, tuitionFee, teacherId } = body;

      // === 입력 검증 ===
      // 반 이름 검증
      if (!name || typeof name !== 'string') {
        return res.status(400).json({ ok: false, error: 'MISSING_NAME', message: '반 이름을 입력해주세요' });
      }
      const trimmedName = name.trim();
      if (trimmedName.length < 1 || trimmedName.length > CLASS.MAX_NAME_LENGTH) {
        return res.status(400).json({ ok: false, error: 'INVALID_NAME', message: `반 이름은 1~${CLASS.MAX_NAME_LENGTH}자여야 합니다` });
      }

      // 요일 검증
      let validDays = [];
      if (days && Array.isArray(days)) {
        validDays = days.filter(d => CLASS.VALID_DAYS.includes(d));
        if (validDays.length !== days.length) {
          return res.status(400).json({ ok: false, error: 'INVALID_DAYS', message: '유효하지 않은 요일이 포함되어 있습니다' });
        }
      }

      // 시간 검증
      const validStartTime = startTime && isValidTime(startTime) ? startTime : TIME.DEFAULT_CLASS_START;
      const validEndTime = endTime && isValidTime(endTime) ? endTime : TIME.DEFAULT_CLASS_END;

      // 수강료 검증
      let validTuitionFee = 0;
      if (tuitionFee !== undefined && tuitionFee !== null) {
        validTuitionFee = parseInt(tuitionFee, 10);
        if (!isValidAmount(validTuitionFee)) {
          return res.status(400).json({ ok: false, error: 'INVALID_TUITION_FEE', message: '수강료는 0 이상의 정수여야 합니다' });
        }
      }

      // 강사 ID 검증 (선택)
      let validTeacherId = null;
      if (teacherId && typeof teacherId === 'string') {
        if (!isValidDocumentId(teacherId)) {
          return res.status(400).json({ ok: false, error: 'INVALID_TEACHER_ID', message: '유효하지 않은 강사 ID입니다' });
        }
        validTeacherId = teacherId;
      }

      const classRef = collections.classes(academyId).doc();
      await classRef.set({
        name: trimmedName,
        days: validDays,
        startTime: validStartTime,
        endTime: validEndTime,
        tuitionFee: validTuitionFee,
        teacherId: validTeacherId,
        isActive: true,
        holidays: [],
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });

      // 강사에게 담당 반 추가
      if (validTeacherId) {
        await updateTeacherClassIds(academyId, validTeacherId, classRef.id, 'add');
      }

      // 감사 로그
      await logAudit('class_create', {
        userId: user.id,
        userType: user.type,
        academyId,
        targetId: classRef.id,
        targetType: 'class',
        details: { className: trimmedName },
      });

      return res.status(201).json({
        ok: true,
        classId: classRef.id
      });
    }

    if (req.method === 'PATCH') {
      // 반 수정 (관리자만, 강사는 제한적 수정)
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { body = {}; }
      }

      const { id, ...updates } = body;

      if (!id) {
        return res.status(400).json({ ok: false, error: 'MISSING_ID', message: '반 ID를 입력해주세요' });
      }

      // ID 검증
      if (!isValidDocumentId(id)) {
        return res.status(400).json({ ok: false, error: 'INVALID_ID', message: '유효하지 않은 반 ID입니다' });
      }

      // 강사는 담당 반만 수정 가능
      if (!isAdmin && !allowedClassIds.includes(id)) {
        return res.status(403).json({ ok: false, error: 'NOT_YOUR_CLASS', message: '담당 반이 아닙니다' });
      }

      const classRef = collections.classes(academyId).doc(id);
      const classDoc = await classRef.get();

      if (!classDoc.exists) {
        return res.status(404).json({ ok: false, error: 'CLASS_NOT_FOUND', message: '반을 찾을 수 없습니다' });
      }

      const updateData = {
        updatedAt: FieldValue.serverTimestamp()
      };

      // 허용된 필드 (관리자 vs 강사)
      const adminFields = ['name', 'days', 'startTime', 'endTime', 'tuitionFee', 'teacherId', 'holidays', 'isActive'];
      const teacherFields = ['holidays']; // 강사는 휴일만 수정 가능

      const allowedFields = isAdmin ? adminFields : teacherFields;
      const changedFields = [];

      for (const field of allowedFields) {
        if (updates[field] !== undefined) {
          // 필드별 검증
          if (field === 'name') {
            const trimmedName = String(updates[field]).trim();
            if (trimmedName.length < 1 || trimmedName.length > 50) {
              return res.status(400).json({ ok: false, error: 'INVALID_NAME', message: '반 이름은 1~50자여야 합니다' });
            }
            updateData[field] = trimmedName;
          } else if (field === 'days') {
            if (!Array.isArray(updates[field])) {
              return res.status(400).json({ ok: false, error: 'INVALID_DAYS', message: '요일은 배열이어야 합니다' });
            }
            const validDays = updates[field].filter(d => VALID_DAYS.includes(d));
            if (validDays.length !== updates[field].length) {
              return res.status(400).json({ ok: false, error: 'INVALID_DAYS', message: '유효하지 않은 요일이 포함되어 있습니다' });
            }
            updateData[field] = validDays;
          } else if (field === 'startTime' || field === 'endTime') {
            if (!isValidTime(updates[field])) {
              return res.status(400).json({ ok: false, error: 'INVALID_TIME', message: '시간 형식이 올바르지 않습니다 (HH:MM)' });
            }
            updateData[field] = updates[field];
          } else if (field === 'tuitionFee') {
            const fee = parseInt(updates[field], 10);
            if (!isValidAmount(fee)) {
              return res.status(400).json({ ok: false, error: 'INVALID_TUITION_FEE', message: '수강료는 0 이상의 정수여야 합니다' });
            }
            updateData[field] = fee;
          } else if (field === 'teacherId') {
            if (updates[field] && !isValidDocumentId(updates[field])) {
              return res.status(400).json({ ok: false, error: 'INVALID_TEACHER_ID', message: '유효하지 않은 강사 ID입니다' });
            }
            updateData[field] = updates[field] || null;
          } else if (field === 'holidays') {
            if (!Array.isArray(updates[field])) {
              return res.status(400).json({ ok: false, error: 'INVALID_HOLIDAYS', message: '휴일은 배열이어야 합니다' });
            }
            // 날짜 형식 검증 (YYYY-MM-DD)
            const validHolidays = updates[field].filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d));
            updateData[field] = validHolidays;
          } else {
            updateData[field] = updates[field];
          }
          changedFields.push(field);
        }
      }

      if (changedFields.length === 0) {
        return res.status(400).json({ ok: false, error: 'NO_CHANGES', message: '수정할 내용이 없습니다' });
      }

      // 강사 변경 시 classIds 동기화
      const existingData = classDoc.data();
      if (changedFields.includes('teacherId')) {
        const oldTeacherId = existingData.teacherId;
        const newTeacherId = updateData.teacherId;

        // 이전 강사에서 반 제거
        if (oldTeacherId && oldTeacherId !== newTeacherId) {
          await updateTeacherClassIds(academyId, oldTeacherId, id, 'remove');
        }
        // 새 강사에게 반 추가
        if (newTeacherId && newTeacherId !== oldTeacherId) {
          await updateTeacherClassIds(academyId, newTeacherId, id, 'add');
        }
      }

      await classRef.update(updateData);

      // 감사 로그
      await logAudit('class_update', {
        userId: user.id,
        userType: user.type,
        academyId,
        targetId: id,
        targetType: 'class',
        details: { changedFields },
      });

      return res.status(200).json({ ok: true, changedFields });
    }

    if (req.method === 'DELETE') {
      // 반 삭제 (관리자만)
      if (!isAdmin) {
        return res.status(403).json({ ok: false, error: 'ADMIN_ONLY', message: '관리자만 반을 삭제할 수 있습니다' });
      }

      const id = req.query?.id || req.body?.id;

      if (!id) {
        return res.status(400).json({ ok: false, error: 'MISSING_ID', message: '반 ID를 입력해주세요' });
      }

      // ID 검증
      if (!isValidDocumentId(id)) {
        return res.status(400).json({ ok: false, error: 'INVALID_ID', message: '유효하지 않은 반 ID입니다' });
      }

      const classRef = collections.classes(academyId).doc(id);
      const classDoc = await classRef.get();

      if (!classDoc.exists) {
        return res.status(404).json({ ok: false, error: 'CLASS_NOT_FOUND', message: '반을 찾을 수 없습니다' });
      }

      const classData = classDoc.data();

      // 이미 삭제된 반인지 확인
      if (!classData.isActive) {
        return res.status(400).json({ ok: false, error: 'ALREADY_DELETED', message: '이미 삭제된 반입니다' });
      }

      // 소프트 삭제 (isActive = false)
      await classRef.update({
        isActive: false,
        deletedAt: FieldValue.serverTimestamp(),
        deletedBy: user.id,
        updatedAt: FieldValue.serverTimestamp()
      });

      // === 동기화: 강사 classIds에서 제거 ===
      if (classData.teacherId) {
        await updateTeacherClassIds(academyId, classData.teacherId, id, 'remove');
      }

      // === 동기화: 학생들 classIds에서 제거 ===
      try {
        const enrollmentsSnap = await collections.enrollments(academyId)
          .where('classIds', 'array-contains', id)
          .get();

        const batch = db.batch();
        enrollmentsSnap.docs.forEach(doc => {
          batch.update(doc.ref, {
            classIds: FieldValue.arrayRemove(id),
            updatedAt: FieldValue.serverTimestamp()
          });
        });

        if (!enrollmentsSnap.empty) {
          await batch.commit();
        }
      } catch (syncError) {
        logError('Failed to sync student classIds on class delete', syncError, { academyId, classId: id });
      }

      // 감사 로그
      await logAudit('class_delete', {
        userId: user.id,
        userType: user.type,
        academyId,
        targetId: id,
        targetType: 'class',
        details: { className: classData.name },
      });

      return res.status(200).json({ ok: true, message: '반이 삭제되었습니다' });
    }

    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });

  } catch (error) {
    logError('Classes API error', error, { academyId, userId: user?.id });
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR', message: '서버 오류가 발생했습니다' });
  }
}
