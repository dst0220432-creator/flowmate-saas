/**
 * 학부모 - 공지사항 조회 API
 * /api/parent/notices
 *
 * GET: 로그인한 학부모의 자녀가 다니는 학원의 공지 조회
 * POST: 댓글 작성
 * Query: ?academyId=... (선택, 특정 학원만)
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

  // 학부모 권한 확인
  if (authResult.user.type !== UserType.PARENT) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '학부모 권한이 필요합니다',
    });
  }

  const user = authResult.user;

  try {
    // POST: 댓글 작성
    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { body = {}; }
      }

      const { academyId, noticeId, content } = body;

      if (!academyId || !noticeId || !content?.trim()) {
        return res.status(400).json({
          ok: false,
          error: 'MISSING_FIELDS',
          message: '학원 ID, 공지 ID, 댓글 내용이 필요합니다',
        });
      }

      const noticeRef = db.collection('academies').doc(academyId).collection('notices').doc(noticeId);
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
        authorId: user.parentId || user.id,
        authorName: user.name || '학부모',
        authorType: 'parent',
        createdAt: FieldValue.serverTimestamp(),
      });

      return res.status(201).json({
        ok: true,
        commentId: commentRef.id,
        message: '댓글이 등록되었습니다',
      });
    }

    const parentId = user.parentId;
    const academyIdFilter = req.query?.academyId || null;
    const noticeIdFilter = req.query?.noticeId || null;

    if (!parentId) {
      return res.status(400).json({
        ok: false,
        error: 'NO_PARENT_ID',
        message: '학부모 정보가 없습니다',
      });
    }

    // parents 컬렉션에서 학부모 문서 조회
    const parentDoc = await collections.parents().doc(parentId).get();
    if (!parentDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'PARENT_NOT_FOUND',
        message: '학부모 정보를 찾을 수 없습니다',
      });
    }

    const parentData = parentDoc.data();
    const parentPhone = parentData.phone1;

    if (!parentPhone) {
      return res.status(400).json({
        ok: false,
        error: 'NO_PHONE',
        message: '전화번호 정보가 없습니다',
      });
    }

    // 전체 학원에서 해당 학부모 전화번호로 등록된 학원과 반 찾기
    const academiesSnapshot = await collections.academies().get();
    const notices = [];
    const parentAcademies = new Map(); // academyId -> { academyName, classIds }

    for (const academyDoc of academiesSnapshot.docs) {
      const academyId = academyDoc.id;

      // 특정 학원 필터가 있으면 해당 학원만 조회
      if (academyIdFilter && academyId !== academyIdFilter) {
        continue;
      }

      const academyData = academyDoc.data();

      // 해당 학원의 enrollments에서 parentPhone으로 검색
      const enrollmentsSnapshot = await collections.enrollments(academyId)
        .where('parentPhone', '==', parentPhone)
        .where('status', '==', 'active')
        .get();

      if (enrollmentsSnapshot.empty) continue;

      // 학부모가 등록된 학원의 반 ID 수집
      const classIds = new Set();
      enrollmentsSnapshot.docs.forEach(doc => {
        const data = doc.data();
        (data.classIds || []).forEach(cid => classIds.add(cid));
      });

      parentAcademies.set(academyId, {
        academyName: academyData.name,
        classIds: Array.from(classIds)
      });

      // 단일 공지 상세 조회
      if (noticeIdFilter && academyIdFilter === academyId) {
        const noticeRef = db.collection('academies').doc(academyId).collection('notices').doc(noticeIdFilter);
        const noticeDoc = await noticeRef.get();

        if (noticeDoc.exists) {
          const noticeData = noticeDoc.data();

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
              academyId,
              academyName: academyData.name,
              title: noticeData.title,
              content: noticeData.content,
              allowComments: noticeData.allowComments !== false,
              createdAt: noticeData.createdAt?.toDate?.()?.toISOString() || null,
              authorName: noticeData.createdByName || noticeData.authorName,
            },
            comments,
          });
        }
      }

      // 공지사항 조회
      const noticesSnapshot = await db.collection('academies').doc(academyId)
        .collection('notices')
        .orderBy('createdAt', 'desc')
        .limit(20)
        .get();

      for (const noticeDoc of noticesSnapshot.docs) {
        const noticeData = noticeDoc.data();

        // 공지 대상 확인
        const targetType = noticeData.targetType || 'all';
        const targetClassIds = noticeData.targetClassIds || [];

        let isTarget = false;
        if (targetType === 'all') {
          isTarget = true;
        } else if (targetType === 'class' && targetClassIds.length > 0) {
          isTarget = targetClassIds.some(cid => classIds.has(cid));
        }

        if (isTarget) {
          // 댓글 수 조회
          const commentsSnap = await noticeDoc.ref.collection('comments').get();

          notices.push({
            id: noticeDoc.id,
            academyId,
            academyName: academyData.name,
            title: noticeData.title,
            content: noticeData.content,
            allowComments: noticeData.allowComments !== false,
            commentCount: commentsSnap.size,
            createdAt: noticeData.createdAt?.toDate?.()?.toISOString() || null,
          });
        }
      }
    }

    // 최신순 정렬
    notices.sort((a, b) => {
      const dateA = a.createdAt ? new Date(a.createdAt) : new Date(0);
      const dateB = b.createdAt ? new Date(b.createdAt) : new Date(0);
      return dateB - dateA;
    });

    return res.status(200).json({
      ok: true,
      notices: notices.slice(0, 30),
    });
  } catch (error) {
    logError('Parent notices error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}
