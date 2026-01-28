/**
 * 학생 - 시간표 API
 * /api/student/schedule
 *
 * GET: 학생의 시간표 조회
 */
import { collections, isFirebaseInitialized } from '../_core/firebase.js';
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

  // 학생 또는 학부모 권한 확인
  const user = authResult.user;
  if (![UserType.STUDENT, UserType.PARENT].includes(user.type)) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '학생 또는 학부모 권한이 필요합니다',
    });
  }

  let academyId = req.query.academyId || user.academyId;
  let studentId = req.query.studentId || user.studentId;

  // 학부모인 경우: studentId 필수 (자녀 지정)
  if (user.type === UserType.PARENT) {
    if (!studentId) {
      return res.status(400).json({
        ok: false,
        error: 'MISSING_STUDENT_ID',
        message: '조회할 자녀 ID를 지정해주세요',
      });
    }
    // academyId가 없으면 studentId로 학원 조회
    if (!academyId) {
      // 학부모의 자녀 목록에서 해당 학생의 학원 ID 조회
      const parentDoc = await collections.parents().doc(user.parentId).get();
      if (parentDoc.exists) {
        const parentData = parentDoc.data();
        const studentInfo = parentData.students?.find(s => s.studentId === studentId);
        if (studentInfo) {
          academyId = studentInfo.academyId;
        }
      }
    }
  }

  // 학생인 경우: 본인 정보만 조회 가능
  if (user.type === UserType.STUDENT && studentId !== user.studentId) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '본인의 시간표만 조회할 수 있습니다',
    });
  }

  if (!academyId || !studentId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_PARAMS',
      message: '학원 ID와 학생 ID가 필요합니다',
    });
  }

  // 학부모인 경우: 부모-자녀 관계 확인
  if (user.type === UserType.PARENT) {
    const enrollmentDoc = await collections.enrollments(academyId).doc(studentId).get();
    if (!enrollmentDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'STUDENT_NOT_FOUND',
        message: '학생 정보를 찾을 수 없습니다',
      });
    }
    const parentPhone = collections.parents && await collections.parents().doc(user.parentId).get()
      .then(doc => doc.exists ? doc.data().phone1 : null);
    if (enrollmentDoc.data().parentPhone !== parentPhone) {
      return res.status(403).json({
        ok: false,
        error: 'NOT_YOUR_CHILD',
        message: '자녀의 정보만 조회할 수 있습니다',
      });
    }
  }

  try {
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

    if (classIds.length === 0) {
      return res.status(200).json({
        ok: true,
        schedule: [],
        today: [],
      });
    }

    // 반 정보 조회
    const classPromises = classIds.map(classId =>
      collections.classes(academyId).doc(classId).get()
    );
    const classDocs = await Promise.all(classPromises);

    // 강사 정보 조회를 위한 ID 수집
    const teacherIds = new Set();
    classDocs.forEach(doc => {
      if (doc.exists && doc.data().teacherId) {
        teacherIds.add(doc.data().teacherId);
      }
    });

    // 강사 정보 조회
    const teacherNames = {};
    for (const teacherId of teacherIds) {
      const staffDoc = await collections.staff(academyId).doc(teacherId).get();
      if (staffDoc.exists) {
        teacherNames[teacherId] = staffDoc.data().name;
      }
    }

    // 요일 맵핑
    const dayMap = {
      'mon': '월',
      'tue': '화',
      'wed': '수',
      'thu': '목',
      'fri': '금',
      'sat': '토',
      'sun': '일'
    };

    const dayOrder = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

    // 시간표 구성
    const schedule = [];

    classDocs.forEach(doc => {
      if (!doc.exists || !doc.data().isActive) return;

      const data = doc.data();
      const teacherName = data.teacherId ? teacherNames[data.teacherId] : null;

      if (data.days && data.days.length > 0) {
        data.days.forEach(day => {
          schedule.push({
            id: doc.id,
            classId: doc.id,
            name: data.name,
            day: day,
            dayKr: dayMap[day] || day,
            startTime: data.startTime,
            endTime: data.endTime,
            teacherId: data.teacherId,
            teacherName,
            room: data.room || null,
          });
        });
      }
    });

    // 요일 순으로 정렬, 같은 요일이면 시작 시간순
    schedule.sort((a, b) => {
      const dayOrderA = dayOrder.indexOf(a.day);
      const dayOrderB = dayOrder.indexOf(b.day);
      if (dayOrderA !== dayOrderB) return dayOrderA - dayOrderB;
      return (a.startTime || '').localeCompare(b.startTime || '');
    });

    // 오늘 수업 필터링
    const now = new Date();
    const todayDays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    const today = todayDays[now.getDay()];

    const todaySchedule = schedule
      .filter(s => s.day === today)
      .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

    return res.status(200).json({
      ok: true,
      schedule,
      today: todaySchedule,
      todayDay: dayMap[today],
    });
  } catch (error) {
    logError('Student schedule error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}
