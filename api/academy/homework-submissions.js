/**
 * 숙제 제출 API
 * /api/academy/homework-submissions
 *
 * GET: 제출 목록 조회 (학원용) / 내 제출 조회 (학생용)
 * POST: 숙제 제출
 * PATCH: 채점 (선생님) / 제출 수정 (학생)
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
import { logError } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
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

  try {
    // GET: 제출 목록 조회
    if (req.method === 'GET') {
      const { homeworkId, studentId, submissionId } = req.query;

      // 단일 제출 조회
      if (submissionId && homeworkId) {
        const doc = await collections.homeworkSubmissions(academyId, homeworkId).doc(submissionId).get();
        if (!doc.exists) {
          return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
        }
        return res.status(200).json({
          ok: true,
          submission: { id: doc.id, ...doc.data() }
        });
      }

      // 학생: 본인 제출만 조회
      if (user.type === UserType.STUDENT || user.type === UserType.PARENT) {
        const myStudentId = studentId || user.enrollmentId || user.studentId;

        if (!myStudentId) {
          return res.status(400).json({ ok: false, error: 'STUDENT_ID_REQUIRED' });
        }

        // 특정 숙제의 내 제출
        if (homeworkId) {
          const snapshot = await collections.homeworkSubmissions(academyId, homeworkId)
            .where('studentId', '==', myStudentId)
            .limit(1)
            .get();

          const submission = snapshot.empty ? null : {
            id: snapshot.docs[0].id,
            ...snapshot.docs[0].data(),
            submittedAt: snapshot.docs[0].data().submittedAt?.toDate?.()?.toISOString(),
            gradedAt: snapshot.docs[0].data().gradedAt?.toDate?.()?.toISOString(),
          };

          return res.status(200).json({ ok: true, submission });
        }

        // 전체 숙제에서 내 제출 상태 조회
        const homeworkSnapshot = await collections.homework(academyId)
          .orderBy('dueDate', 'desc')
          .limit(20)
          .get();

        const homeworkWithSubmissions = await Promise.all(
          homeworkSnapshot.docs.map(async (hwDoc) => {
            const hwData = hwDoc.data();

            // 내 제출 조회
            const subSnapshot = await collections.homeworkSubmissions(academyId, hwDoc.id)
              .where('studentId', '==', myStudentId)
              .limit(1)
              .get();

            const submission = subSnapshot.empty ? null : {
              id: subSnapshot.docs[0].id,
              ...subSnapshot.docs[0].data(),
              submittedAt: subSnapshot.docs[0].data().submittedAt?.toDate?.()?.toISOString(),
            };

            return {
              id: hwDoc.id,
              title: hwData.title,
              description: hwData.description,
              dueDate: hwData.dueDate?.toDate?.()?.toISOString(),
              attachments: hwData.attachments || [],
              submission,
            };
          })
        );

        return res.status(200).json({ ok: true, homework: homeworkWithSubmissions });
      }

      // 학원 관리자/강사: 특정 숙제의 전체 제출 조회
      if (homeworkId) {
        const snapshot = await collections.homeworkSubmissions(academyId, homeworkId)
          .orderBy('submittedAt', 'desc')
          .get();

        const submissions = snapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data(),
          submittedAt: doc.data().submittedAt?.toDate?.()?.toISOString(),
          gradedAt: doc.data().gradedAt?.toDate?.()?.toISOString(),
        }));

        return res.status(200).json({ ok: true, submissions });
      }

      return res.status(400).json({ ok: false, error: 'HOMEWORK_ID_REQUIRED' });
    }

    // POST: 숙제 제출
    if (req.method === 'POST') {
      const { homeworkId, content, attachments } = req.body;
      const studentId = req.body.studentId || user.enrollmentId || user.studentId;

      if (!homeworkId) {
        return res.status(400).json({ ok: false, error: 'HOMEWORK_ID_REQUIRED' });
      }

      if (!studentId) {
        return res.status(400).json({ ok: false, error: 'STUDENT_ID_REQUIRED' });
      }

      if (!content && (!attachments || attachments.length === 0)) {
        return res.status(400).json({
          ok: false,
          error: 'CONTENT_REQUIRED',
          message: '내용 또는 첨부파일을 입력해주세요',
        });
      }

      // 숙제 존재 확인
      const homeworkDoc = await collections.homework(academyId).doc(homeworkId).get();
      if (!homeworkDoc.exists) {
        return res.status(404).json({ ok: false, error: 'HOMEWORK_NOT_FOUND' });
      }

      // 학생 정보 조회
      const enrollmentDoc = await collections.enrollments(academyId).doc(studentId).get();
      const studentName = enrollmentDoc.exists ? enrollmentDoc.data().studentName : '알 수 없음';

      // 기존 제출 확인
      const existingSnapshot = await collections.homeworkSubmissions(academyId, homeworkId)
        .where('studentId', '==', studentId)
        .limit(1)
        .get();

      if (!existingSnapshot.empty) {
        // 기존 제출 업데이트
        const existingDoc = existingSnapshot.docs[0];
        await existingDoc.ref.update({
          content: content?.trim() || '',
          attachments: attachments || [],
          updatedAt: FieldValue.serverTimestamp(),
          status: 'submitted',
        });

        return res.status(200).json({
          ok: true,
          submissionId: existingDoc.id,
          message: '숙제가 수정되었습니다',
        });
      }

      // 새 제출 생성
      const submissionData = {
        homeworkId,
        studentId,
        studentName,
        content: content?.trim() || '',
        attachments: attachments || [],
        status: 'submitted', // submitted, graded
        submittedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        score: null,
        feedback: null,
        gradedBy: null,
        gradedAt: null,
      };

      const docRef = await collections.homeworkSubmissions(academyId, homeworkId).add(submissionData);

      // 숙제 제출 카운트 증가
      await collections.homework(academyId).doc(homeworkId).update({
        submissionCount: FieldValue.increment(1),
      });

      return res.status(201).json({
        ok: true,
        submissionId: docRef.id,
        message: '숙제가 제출되었습니다',
      });
    }

    // PATCH: 채점 또는 제출 수정
    if (req.method === 'PATCH') {
      const { homeworkId, submissionId, score, feedback, content, attachments, action } = req.body;

      if (!homeworkId || !submissionId) {
        return res.status(400).json({ ok: false, error: 'MISSING_IDS' });
      }

      const submissionRef = collections.homeworkSubmissions(academyId, homeworkId).doc(submissionId);
      const submissionDoc = await submissionRef.get();

      if (!submissionDoc.exists) {
        return res.status(404).json({ ok: false, error: 'SUBMISSION_NOT_FOUND' });
      }

      // 채점 (선생님/관리자만)
      if (action === 'grade') {
        if (![UserType.ACADEMY_ADMIN, UserType.TEACHER, UserType.SUPERADMIN].includes(user.type)) {
          return res.status(403).json({ ok: false, error: 'FORBIDDEN' });
        }

        const wasGraded = submissionDoc.data().status === 'graded';

        await submissionRef.update({
          score: score !== undefined ? score : null,
          feedback: feedback?.trim() || null,
          status: 'graded',
          gradedBy: user.id,
          gradedByName: user.name || user.email,
          gradedAt: FieldValue.serverTimestamp(),
        });

        // 채점 카운트 증가 (처음 채점하는 경우만)
        if (!wasGraded) {
          await collections.homework(academyId).doc(homeworkId).update({
            gradedCount: FieldValue.increment(1),
          });
        }

        return res.status(200).json({ ok: true, message: '채점이 완료되었습니다' });
      }

      // 제출 수정 (학생만, 채점 전에만)
      if (submissionDoc.data().status === 'graded') {
        return res.status(400).json({
          ok: false,
          error: 'ALREADY_GRADED',
          message: '이미 채점된 숙제는 수정할 수 없습니다',
        });
      }

      const updates = { updatedAt: FieldValue.serverTimestamp() };
      if (content !== undefined) updates.content = content.trim();
      if (attachments !== undefined) updates.attachments = attachments;

      await submissionRef.update(updates);

      return res.status(200).json({ ok: true, message: '제출이 수정되었습니다' });
    }

    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  } catch (error) {
    logError('Homework submissions API error', error, { academyId });
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}
