/**
 * 학생 - 숙제 API
 * /api/student/homework
 *
 * GET: 학생의 숙제 목록 조회
 * POST: 숙제 제출 (기존 제출이 있으면 업데이트, 채점 전까지만 가능)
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
  const studentId = req.query.studentId || user.studentId;

  if (!academyId || !studentId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_PARAMS',
      message: '학원 ID와 학생 ID가 필요합니다',
    });
  }

  // 본인 확인
  if (studentId !== user.studentId) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '본인의 숙제만 조회할 수 있습니다',
    });
  }

  try {
    if (req.method === 'GET') {
      return handleGet(req, res, academyId, studentId);
    } else if (req.method === 'POST') {
      return handlePost(req, res, academyId, studentId, user);
    }

    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  } catch (error) {
    logError('Student homework error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * 숙제 목록 조회
 */
async function handleGet(req, res, academyId, studentId) {
  const { status, homeworkId } = req.query;

  // 학생의 반 정보 조회
  const enrollmentDoc = await collections.enrollments(academyId).doc(studentId).get();
  if (!enrollmentDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'STUDENT_NOT_FOUND',
      message: '학생 정보를 찾을 수 없습니다',
    });
  }

  const studentData = enrollmentDoc.data();
  const classIds = studentData.classIds || [];

  // 단일 숙제 조회
  if (homeworkId) {
    const homeworkDoc = await collections.homework(academyId).doc(homeworkId).get();
    if (!homeworkDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'NOT_FOUND',
        message: '숙제를 찾을 수 없습니다',
      });
    }

    const homeworkData = homeworkDoc.data();

    // 해당 학생의 반 숙제인지 확인
    const isMyClass = homeworkData.classIds.some(cid => classIds.includes(cid));
    if (!isMyClass) {
      return res.status(403).json({
        ok: false,
        error: 'FORBIDDEN',
        message: '본인 반의 숙제만 조회할 수 있습니다',
      });
    }

    // 제출 정보 조회
    const submissionDoc = await collections.homeworkSubmissions(academyId, homeworkId).doc(studentId).get();
    const submission = submissionDoc.exists ? submissionDoc.data() : null;

    // 반 이름 조회
    let className = '';
    if (homeworkData.classIds.length > 0) {
      const classDoc = await collections.classes(academyId).doc(homeworkData.classIds[0]).get();
      if (classDoc.exists) {
        className = classDoc.data().name;
      }
    }

    return res.status(200).json({
      ok: true,
      homework: {
        id: homeworkDoc.id,
        ...homeworkData,
        className,
        dueDate: homeworkData.dueDate?.toDate?.()?.toISOString() || homeworkData.dueDate,
        createdAt: homeworkData.createdAt?.toDate?.()?.toISOString() || homeworkData.createdAt,
        submission: submission ? {
          status: submission.status,
          content: submission.content,
          fileUrls: submission.fileUrls || [],
          submittedAt: submission.submittedAt?.toDate?.()?.toISOString() || submission.submittedAt,
          grade: submission.grade,
          feedback: submission.feedback,
          gradedAt: submission.gradedAt?.toDate?.()?.toISOString() || submission.gradedAt,
        } : null,
      },
    });
  }

  // 숙제 목록 조회
  if (classIds.length === 0) {
    return res.status(200).json({
      ok: true,
      homework: [],
    });
  }

  // 숙제 조회
  const homeworkSnapshot = await collections.homework(academyId)
    .orderBy('dueDate', 'desc')
    .limit(50)
    .get();

  const homeworkList = [];
  const classNameCache = {};

  for (const doc of homeworkSnapshot.docs) {
    const data = doc.data();

    // 해당 학생의 반 숙제인지 확인
    const isMyClass = data.classIds.some(cid => classIds.includes(cid));
    if (!isMyClass) continue;

    // 제출 정보 조회
    const submissionDoc = await collections.homeworkSubmissions(academyId, doc.id).doc(studentId).get();
    const submission = submissionDoc.exists ? submissionDoc.data() : null;

    // 상태 필터링
    if (status === 'pending' && submission?.status === 'graded') continue;
    if (status === 'submitted' && submission?.status !== 'submitted') continue;
    if (status === 'graded' && submission?.status !== 'graded') continue;

    // 반 이름 캐시
    let className = '';
    if (data.classIds.length > 0) {
      const classId = data.classIds[0];
      if (!classNameCache[classId]) {
        const classDoc = await collections.classes(academyId).doc(classId).get();
        classNameCache[classId] = classDoc.exists ? classDoc.data().name : '';
      }
      className = classNameCache[classId];
    }

    homeworkList.push({
      id: doc.id,
      title: data.title,
      description: data.description,
      className,
      dueDate: data.dueDate?.toDate?.()?.toISOString() || data.dueDate,
      createdAt: data.createdAt?.toDate?.()?.toISOString() || data.createdAt,
      attachments: data.attachments || [],
      submission: submission ? {
        status: submission.status,
        submittedAt: submission.submittedAt?.toDate?.()?.toISOString() || submission.submittedAt,
        grade: submission.grade,
      } : null,
    });
  }

  return res.status(200).json({
    ok: true,
    homework: homeworkList,
  });
}

/**
 * 숙제 제출
 */
async function handlePost(req, res, academyId, studentId, user) {
  const { homeworkId, content, fileUrls } = req.body;

  if (!homeworkId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_HOMEWORK_ID',
      message: '숙제 ID가 필요합니다',
    });
  }

  // 숙제 존재 확인
  const homeworkDoc = await collections.homework(academyId).doc(homeworkId).get();
  if (!homeworkDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'NOT_FOUND',
      message: '숙제를 찾을 수 없습니다',
    });
  }

  const homeworkData = homeworkDoc.data();

  // 학생의 반 정보 확인
  const enrollmentDoc = await collections.enrollments(academyId).doc(studentId).get();
  const studentData = enrollmentDoc.data();
  const classIds = studentData.classIds || [];

  const isMyClass = homeworkData.classIds.some(cid => classIds.includes(cid));
  if (!isMyClass) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '본인 반의 숙제만 제출할 수 있습니다',
    });
  }

  // 기존 제출 확인
  const submissionRef = collections.homeworkSubmissions(academyId, homeworkId).doc(studentId);
  const existingSubmission = await submissionRef.get();

  // 이미 채점된 경우 재제출 불가
  if (existingSubmission.exists && existingSubmission.data().status === 'graded') {
    return res.status(400).json({
      ok: false,
      error: 'ALREADY_GRADED',
      message: '이미 채점된 숙제는 다시 제출할 수 없습니다',
    });
  }

  // 제출 데이터 저장
  const submissionData = {
    studentId,
    studentName: studentData.studentName,
    content: content || '',
    fileUrls: fileUrls || [],
    status: 'submitted',
    submittedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (existingSubmission.exists) {
    // 업데이트
    await submissionRef.update(submissionData);
  } else {
    // 새로 생성
    submissionData.createdAt = FieldValue.serverTimestamp();
    await submissionRef.set(submissionData);

    // 숙제 제출 카운트 증가
    await collections.homework(academyId).doc(homeworkId).update({
      submissionCount: FieldValue.increment(1),
    });
  }

  return res.status(200).json({
    ok: true,
    message: '숙제가 제출되었습니다',
  });
}
