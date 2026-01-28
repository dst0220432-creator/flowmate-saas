/**
 * 숙제 관리 API
 * /api/academy/homework
 *
 * GET: 숙제 목록 조회
 * POST: 숙제 생성
 * PATCH: 숙제 수정
 * DELETE: 숙제 삭제 (소프트 삭제)
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
import { isValidDocumentId, isValidDate, sanitizeHtml, truncate } from '../_core/validation.js';
import { logAudit, logError } from '../_core/logger.js';
import { LIMITS } from '../_core/constants.js';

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

  const authResult = await verifyToken(req);
  if (!authResult.ok) {
    return res.status(401).json({ ok: false, error: authResult.error });
  }

  const user = authResult.user;
  const academyId = req.query.academyId || user.academyId;

  if (!academyId) {
    return res.status(400).json({ ok: false, error: 'ACADEMY_ID_REQUIRED' });
  }

  // 권한 확인 (학원 관리자/강사만)
  if (req.method !== 'GET' && ![UserType.ACADEMY_ADMIN, UserType.TEACHER, UserType.SUPERADMIN].includes(user.type)) {
    return res.status(403).json({ ok: false, error: 'FORBIDDEN' });
  }

  try {
    // GET: 숙제 목록 조회
    if (req.method === 'GET') {
      const { classId, status, homeworkId } = req.query;

      // 단일 숙제 조회
      if (homeworkId) {
        // ID 검증
        if (!isValidDocumentId(homeworkId)) {
          return res.status(400).json({ ok: false, error: 'INVALID_HOMEWORK_ID', message: '유효하지 않은 숙제 ID입니다' });
        }

        const doc = await collections.homework(academyId).doc(homeworkId).get();
        if (!doc.exists) {
          return res.status(404).json({ ok: false, error: 'NOT_FOUND', message: '숙제를 찾을 수 없습니다' });
        }

        const data = doc.data();
        if (data.isDeleted) {
          return res.status(404).json({ ok: false, error: 'NOT_FOUND', message: '숙제를 찾을 수 없습니다' });
        }

        return res.status(200).json({
          ok: true,
          homework: {
            id: doc.id,
            ...data,
            createdAt: data.createdAt?.toDate?.()?.toISOString(),
            dueDate: data.dueDate?.toDate?.()?.toISOString(),
          }
        });
      }

      // 목록 조회 (삭제되지 않은 숙제만)
      // 복합 인덱스 회피: orderBy 없이 조회 후 메모리 정렬
      let query = collections.homework(academyId)
        .where('isDeleted', '==', false);

      if (classId) {
        // classId 검증
        if (!isValidDocumentId(classId)) {
          return res.status(400).json({ ok: false, error: 'INVALID_CLASS_ID', message: '유효하지 않은 반 ID입니다' });
        }
        query = query.where('classIds', 'array-contains', classId);
      }

      // 인덱스 불필요하도록 메모리 정렬
      const snapshot = await query.limit(LIMITS.MAX_HOMEWORK_PER_PAGE * 2).get();

      let homeworkList = snapshot.docs.map(doc => {
        const data = doc.data();
        return {
          id: doc.id,
          ...data,
          createdAt: data.createdAt?.toDate?.()?.toISOString(),
          dueDate: data.dueDate?.toDate?.()?.toISOString(),
        };
      });

      // 메모리 정렬: createdAt 내림차순 (최신순)
      homeworkList.sort((a, b) => {
        const dateA = a.createdAt ? new Date(a.createdAt) : new Date(0);
        const dateB = b.createdAt ? new Date(b.createdAt) : new Date(0);
        return dateB - dateA;
      });

      // status 필터 (메모리)
      if (status === 'active') {
        const now = new Date();
        homeworkList = homeworkList.filter(h => new Date(h.dueDate) >= now);
      } else if (status === 'expired') {
        const now = new Date();
        homeworkList = homeworkList.filter(h => new Date(h.dueDate) < now);
      }

      // 최대 50개로 제한
      homeworkList = homeworkList.slice(0, 50);

      return res.status(200).json({ ok: true, homework: homeworkList });
    }

    // POST: 숙제 생성
    if (req.method === 'POST') {
      const { title, description, classIds, dueDate, attachments } = req.body;

      if (!title || !classIds || !dueDate) {
        return res.status(400).json({
          ok: false,
          error: 'MISSING_FIELDS',
          message: '제목, 대상 반, 마감일은 필수입니다',
        });
      }

      // === 입력 검증 ===
      // 제목 검증
      const trimmedTitle = String(title).trim();
      if (trimmedTitle.length < 1 || trimmedTitle.length > 200) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_TITLE',
          message: '제목은 1~200자여야 합니다',
        });
      }

      // 설명 검증 (선택, 최대 5000자)
      const trimmedDescription = description ? truncate(String(description).trim(), 5000) : '';

      // 반 ID 검증
      const validClassIds = (Array.isArray(classIds) ? classIds : [classIds])
        .filter(id => id && isValidDocumentId(id));

      if (validClassIds.length === 0) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_CLASS_IDS',
          message: '유효한 반을 선택해주세요',
        });
      }

      // 마감일 검증
      const parsedDueDate = new Date(dueDate);
      if (isNaN(parsedDueDate.getTime())) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_DUE_DATE',
          message: '유효한 마감일을 입력해주세요',
        });
      }

      // 첨부파일 검증 (최대 10개)
      const validAttachments = Array.isArray(attachments)
        ? attachments.slice(0, 10).map(a => ({
            name: truncate(String(a.name || ''), 255),
            url: String(a.url || ''),
            type: String(a.type || ''),
          }))
        : [];

      const homeworkData = {
        title: sanitizeHtml(trimmedTitle),
        description: sanitizeHtml(trimmedDescription),
        classIds: validClassIds,
        dueDate: parsedDueDate,
        attachments: validAttachments,
        createdBy: user.id,
        createdByName: user.name || user.email,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        submissionCount: 0,
        gradedCount: 0,
        isDeleted: false,
      };

      const docRef = await collections.homework(academyId).add(homeworkData);

      // === 알림 발송: 대상 학생/학부모에게 알림 생성 ===
      let notificationCount = 0;
      try {
        // 대상 반의 학생 조회
        const enrollmentsSnap = await collections.enrollments(academyId)
          .where('status', '==', 'active')
          .get();

        const targetStudents = enrollmentsSnap.docs.filter(doc => {
          const studentClassIds = doc.data().classIds || [];
          return studentClassIds.some(cid => validClassIds.includes(cid));
        });

        if (targetStudents.length > 0) {
          const notificationsRef = db.collection('academies').doc(academyId).collection('notifications');
          const batch = db.batch();

          for (const studentDoc of targetStudents) {
            const student = studentDoc.data();

            // 학생 알림
            const studentNotifRef = notificationsRef.doc();
            batch.set(studentNotifRef, {
              type: 'homework',
              targetType: 'student',
              targetId: studentDoc.id,
              title: '새 숙제가 등록되었습니다',
              content: trimmedTitle,
              homeworkId: docRef.id,
              isRead: false,
              createdAt: FieldValue.serverTimestamp(),
            });
            notificationCount++;

            // 학부모 알림
            if (student.parentPhone) {
              const parentNotifRef = notificationsRef.doc();
              batch.set(parentNotifRef, {
                type: 'homework',
                targetType: 'parent',
                targetId: student.parentPhone,
                studentId: studentDoc.id,
                studentName: student.studentName,
                title: '새 숙제가 등록되었습니다',
                content: trimmedTitle,
                homeworkId: docRef.id,
                isRead: false,
                createdAt: FieldValue.serverTimestamp(),
              });
              notificationCount++;
            }
          }

          await batch.commit();
        }
      } catch (notifError) {
        logError('Failed to send homework notifications', notifError, { academyId, homeworkId: docRef.id });
      }

      // 감사 로그
      await logAudit('homework_create', {
        userId: user.id,
        userType: user.type,
        academyId,
        targetId: docRef.id,
        targetType: 'homework',
        details: { title: trimmedTitle, classIds: validClassIds },
      });

      return res.status(201).json({
        ok: true,
        homeworkId: docRef.id,
        notificationCount,
        message: `숙제가 등록되었습니다. ${notificationCount}명에게 알림이 발송됩니다.`,
      });
    }

    // PATCH: 숙제 수정
    if (req.method === 'PATCH') {
      const { homeworkId, title, description, classIds, dueDate, attachments } = req.body;

      if (!homeworkId) {
        return res.status(400).json({ ok: false, error: 'HOMEWORK_ID_REQUIRED', message: '숙제 ID를 입력해주세요' });
      }

      // ID 검증
      if (!isValidDocumentId(homeworkId)) {
        return res.status(400).json({ ok: false, error: 'INVALID_HOMEWORK_ID', message: '유효하지 않은 숙제 ID입니다' });
      }

      // 존재 확인
      const homeworkRef = collections.homework(academyId).doc(homeworkId);
      const homeworkDoc = await homeworkRef.get();

      if (!homeworkDoc.exists) {
        return res.status(404).json({ ok: false, error: 'NOT_FOUND', message: '숙제를 찾을 수 없습니다' });
      }

      const existingData = homeworkDoc.data();
      if (existingData.isDeleted) {
        return res.status(404).json({ ok: false, error: 'ALREADY_DELETED', message: '이미 삭제된 숙제입니다' });
      }

      const updates = { updatedAt: FieldValue.serverTimestamp() };
      const changedFields = [];

      // 제목 수정
      if (title !== undefined) {
        const trimmedTitle = String(title).trim();
        if (trimmedTitle.length < 1 || trimmedTitle.length > 200) {
          return res.status(400).json({ ok: false, error: 'INVALID_TITLE', message: '제목은 1~200자여야 합니다' });
        }
        updates.title = sanitizeHtml(trimmedTitle);
        changedFields.push('title');
      }

      // 설명 수정
      if (description !== undefined) {
        updates.description = sanitizeHtml(truncate(String(description).trim(), 5000));
        changedFields.push('description');
      }

      // 반 수정
      if (classIds !== undefined) {
        const validClassIds = (Array.isArray(classIds) ? classIds : [classIds])
          .filter(id => id && isValidDocumentId(id));
        if (validClassIds.length === 0) {
          return res.status(400).json({ ok: false, error: 'INVALID_CLASS_IDS', message: '유효한 반을 선택해주세요' });
        }
        updates.classIds = validClassIds;
        changedFields.push('classIds');
      }

      // 마감일 수정
      if (dueDate !== undefined) {
        const parsedDueDate = new Date(dueDate);
        if (isNaN(parsedDueDate.getTime())) {
          return res.status(400).json({ ok: false, error: 'INVALID_DUE_DATE', message: '유효한 마감일을 입력해주세요' });
        }
        updates.dueDate = parsedDueDate;
        changedFields.push('dueDate');
      }

      // 첨부파일 수정
      if (attachments !== undefined) {
        updates.attachments = Array.isArray(attachments)
          ? attachments.slice(0, 10).map(a => ({
              name: truncate(String(a.name || ''), 255),
              url: String(a.url || ''),
              type: String(a.type || ''),
            }))
          : [];
        changedFields.push('attachments');
      }

      if (changedFields.length === 0) {
        return res.status(400).json({ ok: false, error: 'NO_CHANGES', message: '수정할 내용이 없습니다' });
      }

      await homeworkRef.update(updates);

      // 감사 로그
      await logAudit('homework_update', {
        userId: user.id,
        userType: user.type,
        academyId,
        targetId: homeworkId,
        targetType: 'homework',
        details: { changedFields },
      });

      return res.status(200).json({ ok: true, message: '숙제가 수정되었습니다', changedFields });
    }

    // DELETE: 숙제 삭제 (소프트 삭제)
    if (req.method === 'DELETE') {
      const { homeworkId } = req.query;

      if (!homeworkId) {
        return res.status(400).json({ ok: false, error: 'HOMEWORK_ID_REQUIRED', message: '숙제 ID를 입력해주세요' });
      }

      // ID 검증
      if (!isValidDocumentId(homeworkId)) {
        return res.status(400).json({ ok: false, error: 'INVALID_HOMEWORK_ID', message: '유효하지 않은 숙제 ID입니다' });
      }

      // 존재 확인
      const homeworkRef = collections.homework(academyId).doc(homeworkId);
      const homeworkDoc = await homeworkRef.get();

      if (!homeworkDoc.exists) {
        return res.status(404).json({ ok: false, error: 'NOT_FOUND', message: '숙제를 찾을 수 없습니다' });
      }

      const existingData = homeworkDoc.data();
      if (existingData.isDeleted) {
        return res.status(400).json({ ok: false, error: 'ALREADY_DELETED', message: '이미 삭제된 숙제입니다' });
      }

      // 소프트 삭제
      await homeworkRef.update({
        isDeleted: true,
        deletedAt: FieldValue.serverTimestamp(),
        deletedBy: user.id,
        updatedAt: FieldValue.serverTimestamp(),
      });

      // 감사 로그
      await logAudit('homework_delete', {
        userId: user.id,
        userType: user.type,
        academyId,
        targetId: homeworkId,
        targetType: 'homework',
        details: { title: existingData.title },
      });

      return res.status(200).json({ ok: true, message: '숙제가 삭제되었습니다' });
    }

    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  } catch (error) {
    logError('Homework API error', error, { academyId, userId: user?.id });
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR', message: '서버 오류가 발생했습니다' });
  }
}
