/**
 * 학원 분석 API
 * GET /api/academy/analytics?type=class-comparison|overview|trends
 *
 * 반별 성과 비교 및 통계 분석
 */
import { collections, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, getTeacherClassIds } from '../_core/auth.js';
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
    return res.status(500).json({ ok: false, error: 'SERVER_CONFIG_ERROR' });
  }

  // 인증 확인
  const auth = await verifyToken(req);
  if (!auth.ok) {
    return res.status(401).json({ ok: false, error: 'UNAUTHORIZED' });
  }

  const user = auth.user;
  if (!['superadmin', 'academy_admin', 'teacher'].includes(user.type)) {
    return res.status(403).json({ ok: false, error: 'NOT_AUTHORIZED' });
  }

  const academyId = user.academyId;
  if (!academyId && user.type !== 'superadmin') {
    return res.status(400).json({ ok: false, error: 'NO_ACADEMY_ID' });
  }

  try {
    const { type = 'class-comparison', month } = req.query;

    // 강사의 담당 반 목록 조회
    const allowedClassIds = await getTeacherClassIds(user);
    const isAdmin = allowedClassIds === null;

    switch (type) {
      case 'class-comparison':
        return handleClassComparison(req, res, academyId, month, isAdmin, allowedClassIds);
      case 'overview':
        return handleOverview(req, res, academyId, month);
      case 'trends':
        return handleTrends(req, res, academyId);
      default:
        return res.status(400).json({
          ok: false,
          error: 'INVALID_TYPE',
          message: 'type은 class-comparison, overview, trends 중 하나여야 합니다',
        });
    }

  } catch (error) {
    logError('Analytics error', error);
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}

/**
 * 반별 성과 비교
 */
async function handleClassComparison(req, res, academyId, month, isAdmin, allowedClassIds) {
  const targetMonth = month || new Date().toISOString().slice(0, 7);

  // 반 목록 조회
  const classesSnap = await collections.classes(academyId)
    .where('isActive', '==', true)
    .get();

  let classes = classesSnap.docs.map(doc => ({
    id: doc.id,
    ...doc.data(),
  }));

  // 강사는 담당 반만
  if (!isAdmin && allowedClassIds) {
    classes = classes.filter(c => allowedClassIds.includes(c.id));
  }

  // 학생 수 집계
  const enrollmentsSnap = await collections.enrollments(academyId)
    .where('status', '==', 'active')
    .get();

  const studentCountByClass = {};
  enrollmentsSnap.docs.forEach(doc => {
    const classIds = doc.data().classIds || [];
    classIds.forEach(cid => {
      studentCountByClass[cid] = (studentCountByClass[cid] || 0) + 1;
    });
  });

  // 출결 데이터 조회
  const attendanceSnap = await collections.attendance(academyId, targetMonth).get();

  const attendanceByClass = {};
  attendanceSnap.docs.forEach(doc => {
    const data = doc.data();
    const cid = data.classId;
    if (!attendanceByClass[cid]) {
      attendanceByClass[cid] = { total: 0, present: 0, late: 0, absent: 0 };
    }
    attendanceByClass[cid].total++;
    if (data.status === 'present') attendanceByClass[cid].present++;
    else if (data.status === 'late') attendanceByClass[cid].late++;
    else if (data.status === 'absent') attendanceByClass[cid].absent++;
  });

  // 숙제 제출률 조회
  const homeworkSnap = await collections.homework(academyId)
    .where('dueDate', '>=', `${targetMonth}-01`)
    .where('dueDate', '<=', `${targetMonth}-31`)
    .get();

  const homeworkByClass = {};
  homeworkSnap.docs.forEach(doc => {
    const data = doc.data();
    const cid = data.classId;
    if (!homeworkByClass[cid]) {
      homeworkByClass[cid] = { total: 0, submitted: 0 };
    }
    homeworkByClass[cid].total++;
    homeworkByClass[cid].submitted += data.submissionCount || 0;
  });

  // 결과 조합
  const comparison = classes.map(cls => {
    const att = attendanceByClass[cls.id] || { total: 0, present: 0, late: 0, absent: 0 };
    const hw = homeworkByClass[cls.id] || { total: 0, submitted: 0 };
    const studentCount = studentCountByClass[cls.id] || 0;

    const attendanceRate = att.total > 0
      ? Math.round((att.present + att.late) / att.total * 100)
      : 0;

    const expectedSubmissions = hw.total * studentCount;
    const homeworkRate = expectedSubmissions > 0
      ? Math.round(hw.submitted / expectedSubmissions * 100)
      : 0;

    return {
      classId: cls.id,
      className: cls.name,
      teacherId: cls.teacherId,
      schedule: cls.days ? `${cls.days.join(',')} ${cls.startTime || ''}-${cls.endTime || ''}` : '',
      studentCount,
      attendance: {
        total: att.total,
        present: att.present,
        late: att.late,
        absent: att.absent,
        rate: attendanceRate,
      },
      homework: {
        assignments: hw.total,
        submissions: hw.submitted,
        expectedSubmissions,
        rate: homeworkRate,
      },
      // 종합 점수 (출석률 70% + 숙제제출률 30%)
      overallScore: Math.round(attendanceRate * 0.7 + homeworkRate * 0.3),
    };
  });

  // 종합 점수순 정렬
  comparison.sort((a, b) => b.overallScore - a.overallScore);

  // 전체 평균 계산
  const avgAttendance = comparison.length > 0
    ? Math.round(comparison.reduce((sum, c) => sum + c.attendance.rate, 0) / comparison.length)
    : 0;
  const avgHomework = comparison.length > 0
    ? Math.round(comparison.reduce((sum, c) => sum + c.homework.rate, 0) / comparison.length)
    : 0;

  return res.status(200).json({
    ok: true,
    month: targetMonth,
    summary: {
      totalClasses: comparison.length,
      totalStudents: Object.values(studentCountByClass).reduce((a, b) => a + b, 0),
      avgAttendanceRate: avgAttendance,
      avgHomeworkRate: avgHomework,
    },
    classes: comparison,
  });
}

/**
 * 학원 전체 개요
 */
async function handleOverview(req, res, academyId, month) {
  const targetMonth = month || new Date().toISOString().slice(0, 7);

  // 학생 수
  const studentsSnap = await collections.enrollments(academyId)
    .where('status', '==', 'active')
    .get();
  const totalStudents = studentsSnap.size;

  // 반 수
  const classesSnap = await collections.classes(academyId)
    .where('isActive', '==', true)
    .get();
  const totalClasses = classesSnap.size;

  // 이번 달 출결
  const attendanceSnap = await collections.attendance(academyId, targetMonth).get();
  let presentCount = 0, lateCount = 0, absentCount = 0;
  attendanceSnap.docs.forEach(doc => {
    const status = doc.data().status;
    if (status === 'present') presentCount++;
    else if (status === 'late') lateCount++;
    else if (status === 'absent') absentCount++;
  });

  // 이번 달 결제
  const invoicesSnap = await collections.invoices(academyId)
    .where('month', '==', targetMonth)
    .get();

  let totalInvoiced = 0, totalPaid = 0, paidCount = 0, unpaidCount = 0;
  invoicesSnap.docs.forEach(doc => {
    const data = doc.data();
    const amount = data.totalAmount || 0;
    totalInvoiced += amount;
    if (data.status === 'paid') {
      totalPaid += amount;
      paidCount++;
    } else {
      unpaidCount++;
    }
  });

  return res.status(200).json({
    ok: true,
    month: targetMonth,
    overview: {
      students: {
        total: totalStudents,
      },
      classes: {
        total: totalClasses,
      },
      attendance: {
        total: attendanceSnap.size,
        present: presentCount,
        late: lateCount,
        absent: absentCount,
        rate: attendanceSnap.size > 0
          ? Math.round((presentCount + lateCount) / attendanceSnap.size * 100)
          : 0,
      },
      payments: {
        totalInvoiced,
        totalPaid,
        paidCount,
        unpaidCount,
        collectionRate: totalInvoiced > 0
          ? Math.round(totalPaid / totalInvoiced * 100)
          : 0,
      },
    },
  });
}

/**
 * 추이 분석 (최근 6개월)
 */
async function handleTrends(req, res, academyId) {
  const months = [];
  const now = new Date();

  for (let i = 5; i >= 0; i--) {
    const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(date.toISOString().slice(0, 7));
  }

  const trends = [];

  for (const month of months) {
    // 출결 데이터
    const attendanceSnap = await collections.attendance(academyId, month).get();
    let present = 0, total = 0;
    attendanceSnap.docs.forEach(doc => {
      total++;
      if (['present', 'late'].includes(doc.data().status)) present++;
    });

    // 결제 데이터
    const invoicesSnap = await collections.invoices(academyId)
      .where('month', '==', month)
      .get();

    let invoiced = 0, paid = 0;
    invoicesSnap.docs.forEach(doc => {
      const data = doc.data();
      invoiced += data.totalAmount || 0;
      if (data.status === 'paid') {
        paid += data.totalAmount || 0;
      }
    });

    trends.push({
      month,
      attendance: {
        total,
        rate: total > 0 ? Math.round(present / total * 100) : 0,
      },
      payments: {
        invoiced,
        paid,
        collectionRate: invoiced > 0 ? Math.round(paid / invoiced * 100) : 0,
      },
    });
  }

  return res.status(200).json({
    ok: true,
    trends,
  });
}
