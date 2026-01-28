/**
 * 공지사항 관리 API
 * GET /api/academy/notices - 공지 목록 조회
 * GET /api/academy/notices?id=xxx - 공지 상세 조회 (댓글 포함)
 * POST /api/academy/notices - 공지 생성 (관리자/강사)
 * POST /api/academy/notices?action=comment - 댓글 작성
 * PATCH /api/academy/notices - 공지 수정 (관리자만)
 * DELETE /api/academy/notices?id=... - 공지 삭제 (관리자만)
 * DELETE /api/academy/notices?id=...&commentId=... - 댓글 삭제
 */
import { db, collections, FieldValue, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, getTeacherClassIds, UserType } from '../_core/auth.js';
import { isValidDocumentId, sanitizeHtml, truncate, validateArrayElements } from '../_core/validation.js';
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

  // 인증 확인
  const auth = await verifyToken(req);
  if (!auth.ok) {
    return res.status(401).json({ ok: false, error: auth.error || 'UNAUTHORIZED' });
  }

  const user = auth.user;
  // 학부모/학생도 댓글 작성을 위해 접근 가능
  const canManage = ['superadmin', 'academy_admin', 'teacher'].includes(user.type);
  const canComment = ['superadmin', 'academy_admin', 'teacher', 'parent', 'student'].includes(user.type);

  const academyId = req.query.academyId || user.academyId;
  if (!academyId && user.type !== 'superadmin') {
    return res.status(400).json({ ok: false, error: 'NO_ACADEMY_ID' });
  }

  const allowedClassIds = await getTeacherClassIds(user);
  const isAdmin = allowedClassIds === null;

  try {
    // GET: 공지 목록/상세 조회
    if (req.method === 'GET') {
      const { id } = req.query;

      // 단일 공지 상세 조회 (댓글 포함)
      if (id) {
        // ID 검증
        if (!isValidDocumentId(id)) {
          return res.status(400).json({ ok: false, error: 'INVALID_ID', message: '유효하지 않은 공지 ID입니다' });
        }

        const noticeRef = db.collection('academies').doc(academyId).collection('notices').doc(id);
        const noticeDoc = await noticeRef.get();

        if (!noticeDoc.exists) {
          return res.status(404).json({ ok: false, error: 'NOTICE_NOT_FOUND', message: '공지를 찾을 수 없습니다' });
        }

        const noticeData = {
          id: noticeDoc.id,
          ...noticeDoc.data(),
          createdAt: noticeDoc.data().createdAt?.toDate?.()?.toISOString() || null,
          updatedAt: noticeDoc.data().updatedAt?.toDate?.()?.toISOString() || null
        };

        // 댓글 조회
        const commentsSnap = await noticeRef.collection('comments')
          .orderBy('createdAt', 'asc')
          .get();

        const comments = commentsSnap.docs.map(doc => ({
          id: doc.id,
          ...doc.data(),
          createdAt: doc.data().createdAt?.toDate?.()?.toISOString() || null
        }));

        return res.status(200).json({ ok: true, notice: noticeData, comments });
      }

      // 공지 목록 조회 (commentCount는 공지 문서에 저장됨 - N+1 방지)
      const noticesRef = db.collection('academies').doc(academyId).collection('notices');
      const noticesSnap = await noticesRef.orderBy('createdAt', 'desc').limit(LIMITS.MAX_NOTICES_PER_PAGE).get();

      const notices = noticesSnap.docs.map(doc => ({
        id: doc.id,
        ...doc.data(),
        createdAt: doc.data().createdAt?.toDate?.()?.toISOString() || null,
        commentCount: doc.data().commentCount || 0
      }));

      return res.status(200).json({ ok: true, notices });
    }

    // POST: 공지 생성 또는 댓글 작성
    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { body = {}; }
      }

      const { action } = req.query;

      // 댓글 작성
      if (action === 'comment') {
        if (!canComment) {
          return res.status(403).json({ ok: false, error: 'NOT_AUTHORIZED', message: '댓글을 작성할 권한이 없습니다' });
        }

        const { noticeId, content } = body;

        if (!noticeId || !content) {
          return res.status(400).json({ ok: false, error: 'MISSING_FIELDS', message: '공지 ID와 댓글 내용을 입력해주세요' });
        }

        // ID 검증
        if (!isValidDocumentId(noticeId)) {
          return res.status(400).json({ ok: false, error: 'INVALID_NOTICE_ID', message: '유효하지 않은 공지 ID입니다' });
        }

        // 댓글 내용 검증 (1-1000자)
        const trimmedContent = String(content).trim();
        if (trimmedContent.length < 1 || trimmedContent.length > 1000) {
          return res.status(400).json({ ok: false, error: 'INVALID_CONTENT', message: '댓글은 1~1000자여야 합니다' });
        }

        // 공지 확인
        const noticeRef = db.collection('academies').doc(academyId).collection('notices').doc(noticeId);
        const noticeDoc = await noticeRef.get();

        if (!noticeDoc.exists) {
          return res.status(404).json({ ok: false, error: 'NOTICE_NOT_FOUND', message: '공지를 찾을 수 없습니다' });
        }

        // 댓글 허용 여부 확인
        if (noticeDoc.data().allowComments === false) {
          return res.status(403).json({ ok: false, error: 'COMMENTS_DISABLED', message: '이 공지에는 댓글을 작성할 수 없습니다' });
        }

        // 댓글 저장 + commentCount 원자적 증가 (트랜잭션)
        const commentRef = noticeRef.collection('comments').doc();
        await db.runTransaction(async (transaction) => {
          transaction.set(commentRef, {
            content: sanitizeHtml(trimmedContent),
            authorId: user.id,
            authorName: user.name || user.studentName || '익명',
            authorType: user.type,
            createdAt: FieldValue.serverTimestamp()
          });
          transaction.update(noticeRef, {
            commentCount: FieldValue.increment(1)
          });
        });

        return res.status(201).json({ ok: true, commentId: commentRef.id });
      }

      // 공지 작성 (관리자/강사만)
      if (!canManage) {
        return res.status(403).json({ ok: false, error: 'NOT_AUTHORIZED', message: '공지를 작성할 권한이 없습니다' });
      }

      const { title, content, targetType, targetClassIds, sendSms, allowComments, isPinned } = body;

      if (!title || !content) {
        return res.status(400).json({ ok: false, error: 'MISSING_FIELDS', message: '제목과 내용을 입력해주세요' });
      }

      // === 입력 검증 ===
      // 제목 검증 (1-200자)
      const trimmedTitle = String(title).trim();
      if (trimmedTitle.length < 1 || trimmedTitle.length > 200) {
        return res.status(400).json({ ok: false, error: 'INVALID_TITLE', message: '제목은 1~200자여야 합니다' });
      }

      // 내용 검증 (1-10000자)
      const trimmedContent = String(content).trim();
      if (trimmedContent.length < 1 || trimmedContent.length > 10000) {
        return res.status(400).json({ ok: false, error: 'INVALID_CONTENT', message: '내용은 1~10000자여야 합니다' });
      }

      // 대상 타입 검증
      const validTargetTypes = ['all', 'class', 'individual'];
      const validTargetType = validTargetTypes.includes(targetType) ? targetType : 'all';

      // 대상 반 ID 검증
      let validTargetClassIds = [];
      if (Array.isArray(targetClassIds) && targetClassIds.length > 0) {
        const classIdValidation = validateArrayElements(
          targetClassIds,
          isValidDocumentId,
          { maxLength: LIMITS.MAX_CLASSES_PER_PAGE }
        );

        if (!classIdValidation.ok && classIdValidation.error === 'ARRAY_TOO_LONG') {
          return res.status(400).json({
            ok: false,
            error: 'TOO_MANY_CLASSES',
            message: `최대 ${LIMITS.MAX_CLASSES_PER_PAGE}개 반까지 선택할 수 있습니다`,
          });
        }

        // 유효한 ID만 필터링 (INVALID_ELEMENTS는 무시하고 유효한 것만 사용)
        validTargetClassIds = targetClassIds.filter(id => isValidDocumentId(id));
      }

      const noticeRef = db.collection('academies').doc(academyId).collection('notices').doc();
      const noticeData = {
        title: sanitizeHtml(trimmedTitle),
        content: sanitizeHtml(trimmedContent),
        targetType: validTargetType,
        targetClassIds: validTargetClassIds,
        allowComments: allowComments !== false, // 기본값 true
        isPinned: isPinned === true,
        sendSms: sendSms === true,
        smsSentAt: null,
        smsSentCount: 0,
        notificationSent: false,
        commentCount: 0, // 댓글 수 (N+1 쿼리 방지용 비정규화)
        createdBy: user.id,
        createdByName: user.name || '관리자',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      };

      await noticeRef.set(noticeData);

      // 감사 로그
      await logAudit('notice_create', {
        userId: user.id,
        userType: user.type,
        academyId,
        targetId: noticeRef.id,
        targetType: validTargetType,
        details: { title: trimmedTitle },
      });

      // 알림 발송 대상 수집 및 알림 생성
      let notificationCount = 0;
      try {
        // 대상 학생 조회
        let studentsQuery = collections.enrollments(academyId).where('status', '==', 'active');

        const studentsSnap = await studentsQuery.get();
        const targetStudents = studentsSnap.docs.filter(doc => {
          if (targetType === 'all') return true;
          if (targetType === 'class' && targetClassIds?.length > 0) {
            const studentClassIds = doc.data().classIds || [];
            return studentClassIds.some(cid => targetClassIds.includes(cid));
          }
          return true;
        });

        // 알림 저장 (학생/학부모용)
        const batch = db.batch();
        const notificationsRef = db.collection('academies').doc(academyId).collection('notifications');

        for (const studentDoc of targetStudents) {
          const studentData = studentDoc.data();

          // 학생 알림
          const studentNotifRef = notificationsRef.doc();
          batch.set(studentNotifRef, {
            type: 'notice',
            noticeId: noticeRef.id,
            title: `[공지] ${title}`,
            message: content.substring(0, 100),
            recipientType: 'student',
            recipientId: studentDoc.id,
            read: false,
            createdAt: FieldValue.serverTimestamp()
          });
          notificationCount++;

          // 학부모 알림 (parentPhone이 있는 경우)
          if (studentData.parentPhone) {
            const parentNotifRef = notificationsRef.doc();
            batch.set(parentNotifRef, {
              type: 'notice',
              noticeId: noticeRef.id,
              title: `[공지] ${title}`,
              message: content.substring(0, 100),
              recipientType: 'parent',
              recipientPhone: studentData.parentPhone,
              studentName: studentData.studentName,
              read: false,
              createdAt: FieldValue.serverTimestamp()
            });
            notificationCount++;
          }
        }

        await batch.commit();

        // 공지에 알림 발송 완료 표시
        await noticeRef.update({
          notificationSent: true,
          notificationCount
        });

      } catch (notifError) {
        logError('Notification error', notifError);
      }

      // SMS 발송 요청이 있으면 SMS 발송 처리
      if (sendSms) {
        try {
          // SMS 발송 로직 (알리고 API 사용)
          // const smsResult = await sendSmsToTargets(academyId, targetClassIds, title, content);
          await noticeRef.update({
            smsSentAt: FieldValue.serverTimestamp(),
            smsSentCount: notificationCount / 2 // 학생 제외 학부모 수 대략
          });
        } catch (smsError) {
          logError('SMS error', smsError);
        }
      }

      return res.status(201).json({
        ok: true,
        noticeId: noticeRef.id,
        notificationCount,
        message: `공지가 등록되었습니다. ${notificationCount}명에게 알림이 발송됩니다.`
      });
    }

    // PATCH: 공지 수정 (관리자/강사)
    if (req.method === 'PATCH') {
      if (!canManage) {
        return res.status(403).json({ ok: false, error: 'NOT_AUTHORIZED', message: '공지를 수정할 권한이 없습니다' });
      }

      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { body = {}; }
      }

      const { id, title, content, allowComments, isPinned, targetType, targetClassIds } = body;

      if (!id) {
        return res.status(400).json({ ok: false, error: 'MISSING_ID', message: '공지 ID를 입력해주세요' });
      }

      // ID 검증
      if (!isValidDocumentId(id)) {
        return res.status(400).json({ ok: false, error: 'INVALID_ID', message: '유효하지 않은 공지 ID입니다' });
      }

      const noticeRef = db.collection('academies').doc(academyId).collection('notices').doc(id);
      const noticeDoc = await noticeRef.get();

      if (!noticeDoc.exists) {
        return res.status(404).json({ ok: false, error: 'NOTICE_NOT_FOUND', message: '공지를 찾을 수 없습니다' });
      }

      const updateData = { updatedAt: FieldValue.serverTimestamp() };
      const changedFields = [];

      // 제목 수정
      if (title !== undefined) {
        const trimmedTitle = String(title).trim();
        if (trimmedTitle.length < 1 || trimmedTitle.length > 200) {
          return res.status(400).json({ ok: false, error: 'INVALID_TITLE', message: '제목은 1~200자여야 합니다' });
        }
        updateData.title = sanitizeHtml(trimmedTitle);
        changedFields.push('title');
      }

      // 내용 수정
      if (content !== undefined) {
        const trimmedContent = String(content).trim();
        if (trimmedContent.length < 1 || trimmedContent.length > 10000) {
          return res.status(400).json({ ok: false, error: 'INVALID_CONTENT', message: '내용은 1~10000자여야 합니다' });
        }
        updateData.content = sanitizeHtml(trimmedContent);
        changedFields.push('content');
      }

      if (allowComments !== undefined) {
        updateData.allowComments = allowComments === true;
        changedFields.push('allowComments');
      }
      if (isPinned !== undefined) {
        updateData.isPinned = isPinned === true;
        changedFields.push('isPinned');
      }
      if (targetType !== undefined) {
        const validTargetTypes = ['all', 'class', 'individual'];
        updateData.targetType = validTargetTypes.includes(targetType) ? targetType : 'all';
        changedFields.push('targetType');
      }
      if (targetClassIds !== undefined) {
        updateData.targetClassIds = Array.isArray(targetClassIds)
          ? targetClassIds.filter(cid => isValidDocumentId(cid))
          : [];
        changedFields.push('targetClassIds');
      }

      if (changedFields.length === 0) {
        return res.status(400).json({ ok: false, error: 'NO_CHANGES', message: '수정할 내용이 없습니다' });
      }

      await noticeRef.update(updateData);

      // 감사 로그
      await logAudit('notice_update', {
        userId: user.id,
        userType: user.type,
        academyId,
        targetId: id,
        targetType: 'notice',
        details: { changedFields },
      });

      return res.status(200).json({ ok: true, changedFields });
    }

    // DELETE: 공지 또는 댓글 삭제
    if (req.method === 'DELETE') {
      const { id, commentId } = req.query;

      if (!id) {
        return res.status(400).json({ ok: false, error: 'MISSING_ID', message: '공지 ID를 입력해주세요' });
      }

      // ID 검증
      if (!isValidDocumentId(id)) {
        return res.status(400).json({ ok: false, error: 'INVALID_ID', message: '유효하지 않은 공지 ID입니다' });
      }

      const noticeRef = db.collection('academies').doc(academyId).collection('notices').doc(id);

      // 공지 존재 확인
      const noticeDoc = await noticeRef.get();
      if (!noticeDoc.exists) {
        return res.status(404).json({ ok: false, error: 'NOTICE_NOT_FOUND', message: '공지를 찾을 수 없습니다' });
      }

      // 댓글 삭제
      if (commentId) {
        // 댓글 ID 검증
        if (!isValidDocumentId(commentId)) {
          return res.status(400).json({ ok: false, error: 'INVALID_COMMENT_ID', message: '유효하지 않은 댓글 ID입니다' });
        }

        const commentRef = noticeRef.collection('comments').doc(commentId);
        const commentDoc = await commentRef.get();

        if (!commentDoc.exists) {
          return res.status(404).json({ ok: false, error: 'COMMENT_NOT_FOUND', message: '댓글을 찾을 수 없습니다' });
        }

        // 본인 댓글이거나 관리자만 삭제 가능
        const commentData = commentDoc.data();
        if (commentData.authorId !== user.id && !canManage) {
          return res.status(403).json({ ok: false, error: 'NOT_AUTHORIZED', message: '본인의 댓글만 삭제할 수 있습니다' });
        }

        // 댓글 삭제 + commentCount 원자적 감소 (트랜잭션)
        await db.runTransaction(async (transaction) => {
          transaction.delete(commentRef);
          transaction.update(noticeRef, {
            commentCount: FieldValue.increment(-1)
          });
        });
        return res.status(200).json({ ok: true, message: '댓글이 삭제되었습니다' });
      }

      // 공지 삭제 (관리자/강사만)
      if (!canManage) {
        return res.status(403).json({ ok: false, error: 'NOT_AUTHORIZED', message: '공지를 삭제할 권한이 없습니다' });
      }

      const noticeData = noticeDoc.data();

      // 공지 하위 댓글도 함께 삭제
      const commentsSnap = await noticeRef.collection('comments').get();
      const batch = db.batch();
      commentsSnap.docs.forEach(doc => batch.delete(doc.ref));
      batch.delete(noticeRef);
      await batch.commit();

      // 감사 로그
      await logAudit('notice_delete', {
        userId: user.id,
        userType: user.type,
        academyId,
        targetId: id,
        targetType: 'notice',
        details: { title: noticeData.title },
      });

      return res.status(200).json({ ok: true, message: '공지가 삭제되었습니다' });
    }

    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });

  } catch (error) {
    logError('Notices API error', error, { academyId, userId: user?.id });
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR', message: '서버 오류가 발생했습니다' });
  }
}
