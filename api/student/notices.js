/**
 * 학생 - 공지사항 API
 * /api/student/notices
 *
 * GET: 공지사항 목록 조회
 * POST: 댓글 작성
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
import { logError } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!['GET', 'POST'].includes(req.method)) {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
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

  // 학생 권한 확인
  if (authResult.user.type !== UserType.STUDENT) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '학생 권한이 필요합니다',
    });
  }

  const user = authResult.user;
  const academyId = req.query.academyId || user.academyId;
  const limit = parseInt(req.query.limit) || 20;
  const noticeId = req.query.noticeId;

  if (!academyId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ACADEMY_ID',
      message: '학원 ID가 필요합니다',
    });
  }

  try {
    // POST: 댓글 작성
    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { body = {}; }
      }

      const { noticeId: postNoticeId, content } = body;

      if (!postNoticeId || !content?.trim()) {
        return res.status(400).json({
          ok: false,
          error: 'MISSING_FIELDS',
          message: '공지 ID와 댓글 내용이 필요합니다',
        });
      }

      const noticeRef = db.collection('academies').doc(academyId).collection('notices').doc(postNoticeId);
      const noticeDoc = await noticeRef.get();

      if (!noticeDoc.exists) {
        return res.status(404).json({
          ok: false,
          error: 'NOT_FOUND',
          message: '공지사항을 찾을 수 없습니다',
        });
      }

      const noticeData = noticeDoc.data();

      // 댓글 허용 여부 확인
      if (noticeData.allowComments === false) {
        return res.status(403).json({
          ok: false,
          error: 'COMMENTS_DISABLED',
          message: '이 공지에는 댓글을 작성할 수 없습니다',
        });
      }

      // 댓글 저장
      const commentRef = noticeRef.collection('comments').doc();
      await commentRef.set({
        content: content.trim(),
        authorId: user.enrollmentId || user.studentId || user.id,
        authorName: user.name || '학생',
        authorType: 'student',
        createdAt: FieldValue.serverTimestamp(),
      });

      return res.status(201).json({
        ok: true,
        commentId: commentRef.id,
        message: '댓글이 등록되었습니다',
      });
    }

    // GET: 단일 공지사항 조회 (댓글 포함)
    if (noticeId) {
      const noticeRef = db.collection('academies').doc(academyId).collection('notices').doc(noticeId);
      const noticeDoc = await noticeRef.get();

      if (!noticeDoc.exists) {
        return res.status(404).json({
          ok: false,
          error: 'NOT_FOUND',
          message: '공지사항을 찾을 수 없습니다',
        });
      }

      const data = noticeDoc.data();

      // 학생에게 공개된 공지인지 확인
      if (data.targetRole && data.targetRole !== 'all' && data.targetRole !== 'student') {
        return res.status(403).json({
          ok: false,
          error: 'FORBIDDEN',
          message: '접근 권한이 없습니다',
        });
      }

      // 댓글 조회
      const commentsSnap = await noticeRef.collection('comments')
        .orderBy('createdAt', 'asc')
        .get();

      const comments = commentsSnap.docs.map(doc => ({
        id: doc.id,
        ...doc.data(),
        createdAt: doc.data().createdAt?.toDate?.()?.toISOString() || null,
      }));

      return res.status(200).json({
        ok: true,
        notice: {
          id: noticeDoc.id,
          title: data.title,
          content: data.content,
          isPinned: data.isPinned || false,
          allowComments: data.allowComments !== false,
          attachments: data.attachments || [],
          createdAt: data.createdAt?.toDate?.()?.toISOString() || data.createdAt,
          authorName: data.authorName || data.createdByName,
        },
        comments,
      });
    }

    // 공지사항 목록 조회
    const noticesRef = db.collection('academies').doc(academyId).collection('notices');

    // 학생에게 공개된 공지만 조회
    const noticesSnapshot = await noticesRef
      .where('isPublished', '==', true)
      .orderBy('isPinned', 'desc')
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();

    const notices = [];

    for (const doc of noticesSnapshot.docs) {
      const data = doc.data();

      // 학생 대상 공지만 필터링
      if (data.targetRole && data.targetRole !== 'all' && data.targetRole !== 'student') {
        continue;
      }

      // 댓글 수 조회
      const commentsSnap = await doc.ref.collection('comments').get();

      notices.push({
        id: doc.id,
        title: data.title,
        summary: data.content ? data.content.substring(0, 100) + (data.content.length > 100 ? '...' : '') : '',
        isPinned: data.isPinned || false,
        allowComments: data.allowComments !== false,
        commentCount: commentsSnap.size,
        createdAt: data.createdAt?.toDate?.()?.toISOString() || data.createdAt,
        authorName: data.authorName || data.createdByName,
      });
    }

    return res.status(200).json({
      ok: true,
      notices,
    });
  } catch (error) {
    logError('Student notices error', error);

    // Firestore 인덱스 오류 처리
    if (error.code === 9) {
      // 인덱스 없이 간단한 쿼리로 폴백
      try {
        const noticesRef = db.collection('academies').doc(academyId).collection('notices');
        const noticesSnapshot = await noticesRef.limit(limit).get();

        const notices = [];
        noticesSnapshot.forEach(doc => {
          const data = doc.data();
          if (data.isPublished === false) return;
          if (data.targetRole && data.targetRole !== 'all' && data.targetRole !== 'student') return;

          notices.push({
            id: doc.id,
            title: data.title,
            summary: data.content ? data.content.substring(0, 100) + (data.content.length > 100 ? '...' : '') : '',
            isPinned: data.isPinned || false,
            createdAt: data.createdAt?.toDate?.()?.toISOString() || data.createdAt,
            authorName: data.authorName,
          });
        });

        // 클라이언트 사이드 정렬
        notices.sort((a, b) => {
          if (a.isPinned !== b.isPinned) return b.isPinned - a.isPinned;
          return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
        });

        return res.status(200).json({
          ok: true,
          notices: notices.slice(0, limit),
        });
      } catch (fallbackError) {
        logError('Fallback query error', fallbackError);
      }
    }

    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}
