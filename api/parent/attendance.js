/**
 * 학부모 - 자녀 출결 조회 API
 * /api/parent/attendance
 *
 * GET: 특정 학생의 출결 데이터 조회
 */
import { db, collections, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
import { logError } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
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

  // 학부모 또는 학생 권한 확인
  const allowedTypes = [UserType.PARENT, UserType.STUDENT];
  if (!allowedTypes.includes(authResult.user.type)) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '학부모 또는 학생 권한이 필요합니다',
    });
  }

  try {
    const { academyId, studentId, month } = req.query;

    if (!academyId || !studentId) {
      return res.status(400).json({
        ok: false,
        error: 'MISSING_PARAMS',
        message: 'academyId와 studentId가 필요합니다',
      });
    }

    // 학생일 경우 자신의 정보만 조회 가능
    if (authResult.user.type === UserType.STUDENT) {
      if (studentId !== authResult.user.studentId) {
        return res.status(403).json({
          ok: false,
          error: 'FORBIDDEN',
          message: '본인의 출결만 조회할 수 있습니다',
        });
      }
    }

    // 학부모일 경우 자녀 확인
    if (authResult.user.type === UserType.PARENT) {
      const parentId = authResult.user.parentId;
      if (!parentId) {
        return res.status(400).json({
          ok: false,
          error: 'NO_PARENT_ID',
          message: '학부모 정보가 없습니다',
        });
      }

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

      // 해당 학생이 이 학부모의 자녀인지 확인
      const enrollmentDoc = await collections.enrollments(academyId).doc(studentId).get();
      if (!enrollmentDoc.exists) {
        return res.status(404).json({
          ok: false,
          error: 'ENROLLMENT_NOT_FOUND',
          message: '등록 정보를 찾을 수 없습니다',
        });
      }

      const enrollmentData = enrollmentDoc.data();

      // 이 학부모의 자녀인지 확인
      if (enrollmentData.parentPhone !== parentPhone) {
        return res.status(403).json({
          ok: false,
          error: 'NOT_YOUR_CHILD',
          message: '자녀 정보에 접근할 수 없습니다',
        });
      }
    }

    // studentId는 enrollment ID이므로 직접 조회
    const enrollmentDoc = await collections.enrollments(academyId).doc(studentId).get();

    if (!enrollmentDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'ENROLLMENT_NOT_FOUND',
        message: '등록 정보를 찾을 수 없습니다',
      });
    }

    const enrollmentData = enrollmentDoc.data();
    const classIds = enrollmentData.classIds || [];

    // 월 파라미터 (기본: 현재 월)
    const targetMonth = month || new Date().toISOString().slice(0, 7);

    // 출결 데이터 조회
    const attendanceRecords = [];
    let presentCount = 0;
    let lateCount = 0;
    let absentCount = 0;
    let totalCount = 0;

    // 반 이름 조회용 캐시
    const classNameCache = {};
    for (const classId of classIds) {
      const classDoc = await collections.classes(academyId).doc(classId).get();
      if (classDoc.exists) {
        classNameCache[classId] = classDoc.data().name;
      }
    }

    // 출석 기록 조회 (records 컬렉션에서 studentId로 필터)
    const recordsRef = collections.attendance(academyId, targetMonth);
    const recordsSnap = await recordsRef.where('studentId', '==', studentId).get();

    for (const doc of recordsSnap.docs) {
      const record = doc.data();
      if (record.status) {
        totalCount++;
        if (record.status === 'present') presentCount++;
        else if (record.status === 'late') lateCount++;
        else if (record.status === 'absent') absentCount++;

        attendanceRecords.push({
          date: record.date,
          time: record.time || '',
          status: record.status,
          className: classNameCache[record.classId] || record.classId,
        });
      }
    }

    // 날짜순 정렬 (최신순)
    attendanceRecords.sort((a, b) => b.date.localeCompare(a.date));

    return res.status(200).json({
      ok: true,
      month: targetMonth,
      summary: {
        total: totalCount,
        present: presentCount,
        late: lateCount,
        absent: absentCount,
      },
      records: attendanceRecords.slice(0, 20), // 최근 20개
    });
  } catch (error) {
    logError('Parent attendance error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}
