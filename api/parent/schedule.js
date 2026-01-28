/**
 * 학부모 - 자녀 시간표 API
 * /api/parent/schedule
 *
 * GET: 로그인한 학부모의 자녀 시간표 조회
 * Query: ?studentId=... (선택, 특정 자녀만)
 */
import { db, collections, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
import { logError } from '../_core/logger.js';

// 요일 한글 -> 숫자 매핑
const WEEKDAY_MAP = { '일': 0, '월': 1, '화': 2, '수': 3, '목': 4, '금': 5, '토': 6 };
const WEEKDAY_KOR = ['일', '월', '화', '수', '목', '금', '토'];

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

  // 학부모 권한 확인
  if (authResult.user.type !== UserType.PARENT) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '학부모 권한이 필요합니다',
    });
  }

  try {
    const parentId = authResult.user.parentId;
    const studentIdFilter = req.query?.studentId || null;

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

    // 전체 학원에서 해당 학부모 전화번호로 등록된 학생들의 시간표 찾기
    const academiesSnapshot = await collections.academies().get();
    const schedules = [];
    const studentSchedules = {};

    for (const academyDoc of academiesSnapshot.docs) {
      const academyId = academyDoc.id;
      const academyData = academyDoc.data();

      // 해당 학원의 enrollments에서 parentPhone으로 검색
      const enrollmentsSnapshot = await collections.enrollments(academyId)
        .where('parentPhone', '==', parentPhone)
        .where('status', '==', 'active')
        .get();

      for (const enrollDoc of enrollmentsSnapshot.docs) {
        const enrollData = enrollDoc.data();
        const studentId = enrollDoc.id;

        // 특정 학생 필터가 있으면 해당 학생만 조회
        if (studentIdFilter && studentId !== studentIdFilter) {
          continue;
        }

        if (!studentSchedules[studentId]) {
          studentSchedules[studentId] = {
            studentId,
            studentName: enrollData.studentName,
            academyId,
            academyName: academyData.name,
            grade: enrollData.grade,
            classes: []
          };
        }

        // 반 정보 조회
        const classIds = enrollData.classIds || [];
        for (const classId of classIds) {
          const classDoc = await collections.classes(academyId).doc(classId).get();
          if (classDoc.exists) {
            const classData = classDoc.data();

            // 강사 정보 조회
            let teacherName = null;
            if (classData.teacherId) {
              const staffDoc = await collections.staff(academyId).doc(classData.teacherId).get();
              if (staffDoc.exists) {
                teacherName = staffDoc.data().name;
              }
            }

            studentSchedules[studentId].classes.push({
              classId,
              className: classData.name,
              days: classData.days || [],
              startTime: classData.startTime,
              endTime: classData.endTime,
              teacherName,
              location: classData.location || null
            });
          }
        }
      }
    }

    // 학생별 시간표를 배열로 변환
    const students = Object.values(studentSchedules);

    // 주간 시간표 형태로 변환 (선택적)
    const weeklySchedule = generateWeeklySchedule(students);

    return res.status(200).json({
      ok: true,
      students,
      weeklySchedule
    });
  } catch (error) {
    logError('Parent schedule error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

// 주간 시간표 생성
function generateWeeklySchedule(students) {
  const schedule = {
    mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: []
  };

  const dayMap = {
    '월': 'mon', '화': 'tue', '수': 'wed', '목': 'thu', '금': 'fri', '토': 'sat', '일': 'sun'
  };

  for (const student of students) {
    for (const cls of student.classes) {
      for (const day of (cls.days || [])) {
        const dayKey = dayMap[day];
        if (dayKey) {
          schedule[dayKey].push({
            studentId: student.studentId,
            studentName: student.studentName,
            academyName: student.academyName,
            classId: cls.classId,
            className: cls.className,
            startTime: cls.startTime,
            endTime: cls.endTime,
            teacherName: cls.teacherName
          });
        }
      }
    }
  }

  // 각 요일별로 시작 시간 순으로 정렬
  for (const day of Object.keys(schedule)) {
    schedule[day].sort((a, b) => {
      const timeA = a.startTime || '00:00';
      const timeB = b.startTime || '00:00';
      return timeA.localeCompare(timeB);
    });
  }

  return schedule;
}
