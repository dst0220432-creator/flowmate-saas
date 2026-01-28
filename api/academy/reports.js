/**
 * 학생 리포트 API
 * /api/academy/reports
 *
 * GET: 학생 리포트 데이터 조회
 */
import { db, collections, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
import { logError } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') return res.status(200).end();

  if (!isFirebaseInitialized()) {
    return res.status(500).json({ ok: false, error: 'SERVER_CONFIG_ERROR' });
  }

  const authResult = await verifyToken(req);
  if (!authResult.ok) {
    return res.status(401).json({ ok: false, error: authResult.error });
  }

  const user = authResult.user;
  const academyId = req.query.academyId || user.academyId;
  const { studentId, period } = req.query;

  if (!academyId) {
    return res.status(400).json({ ok: false, error: 'ACADEMY_ID_REQUIRED' });
  }

  if (!studentId) {
    return res.status(400).json({ ok: false, error: 'STUDENT_ID_REQUIRED' });
  }

  try {
    // GET: 학생 리포트 데이터
    if (req.method === 'GET') {
      // 권한 체크
      if (user.type === UserType.PARENT) {
        // 학부모는 자녀만 조회 가능
        const student = await collections.enrollments(academyId).doc(studentId).get();
        if (!student.exists) {
          return res.status(404).json({ ok: false, error: 'STUDENT_NOT_FOUND' });
        }
        const studentData = student.data();
        if (studentData.parentPhone !== user.phone && studentData.parentPhone2 !== user.phone) {
          return res.status(403).json({ ok: false, error: 'NOT_YOUR_CHILD' });
        }
      }

      // 기간 설정 (기본: 최근 3개월)
      const months = parseInt(period) || 3;
      const startDate = new Date();
      startDate.setMonth(startDate.getMonth() - months);
      const startDateStr = startDate.toISOString().split('T')[0];

      // 학생 기본 정보
      const studentDoc = await collections.enrollments(academyId).doc(studentId).get();
      if (!studentDoc.exists) {
        return res.status(404).json({ ok: false, error: 'STUDENT_NOT_FOUND' });
      }
      const studentInfo = { id: studentDoc.id, ...studentDoc.data() };

      // 반 정보 조회
      let classInfo = [];
      if (studentInfo.classIds && studentInfo.classIds.length > 0) {
        const classSnapshot = await collections.classes(academyId).get();
        classInfo = classSnapshot.docs
          .filter(doc => studentInfo.classIds.includes(doc.id))
          .map(doc => ({ id: doc.id, ...doc.data() }));
      }

      // 출결 데이터 조회 (병렬 처리 - N+1 쿼리 방지)
      const now = new Date();
      const monthStrings = [];
      for (let i = 0; i < months; i++) {
        const targetDate = new Date(now.getFullYear(), now.getMonth() - i, 1);
        monthStrings.push(`${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}`);
      }

      // 모든 월의 출석부를 병렬로 조회
      const sheetsResults = await Promise.allSettled(
        monthStrings.map(monthStr =>
          db.collection('academies').doc(academyId)
            .collection('attendance').doc(monthStr)
            .collection('sheets').get()
        )
      );

      // 결과 처리
      const attendanceRecords = [];
      for (const result of sheetsResults) {
        if (result.status !== 'fulfilled') continue;

        const sheetsSnapshot = result.value;
        for (const sheetDoc of sheetsSnapshot.docs) {
          const sheetData = sheetDoc.data();
          const studentAttendance = sheetData.students?.find(s => s.studentId === studentId);

          if (studentAttendance && studentAttendance.cells) {
            const sessions = sheetData.sessions || [];
            for (const [sessionId, cell] of Object.entries(studentAttendance.cells)) {
              const session = sessions.find(s => s.id === sessionId);
              if (session && cell.status) {
                attendanceRecords.push({
                  date: session.date,
                  status: cell.status,
                  time: cell.time,
                  classId: sheetDoc.id,
                  className: sheetData.className
                });
              }
            }
          }
        }
      }

      // 출결 통계 계산
      const attendanceSummary = {
        total: attendanceRecords.length,
        present: attendanceRecords.filter(r => r.status === 'present').length,
        late: attendanceRecords.filter(r => r.status === 'late').length,
        absent: attendanceRecords.filter(r => r.status === 'absent').length,
        rate: 0
      };
      if (attendanceSummary.total > 0) {
        attendanceSummary.rate = Math.round(
          ((attendanceSummary.present + attendanceSummary.late) / attendanceSummary.total) * 100
        );
      }

      // 숙제 데이터 조회
      const homeworkSnapshot = await collections.homework(academyId)
        .where('createdAt', '>=', new Date(startDateStr))
        .orderBy('createdAt', 'desc')
        .get();

      const homeworkList = [];
      const homeworkStats = {
        total: 0,
        submitted: 0,
        graded: 0,
        averageScore: null,
        scores: []
      };

      for (const hwDoc of homeworkSnapshot.docs) {
        const hwData = hwDoc.data();

        // 학생이 해당 숙제 대상인지 확인
        const studentClasses = studentInfo.classIds || [];
        const hwClasses = hwData.classIds || [];
        const isTarget = hwClasses.some(cid => studentClasses.includes(cid));

        if (!isTarget) continue;

        homeworkStats.total++;

        // 제출 내역 조회
        try {
          const submissionDoc = await db.collection('academies').doc(academyId)
            .collection('homework').doc(hwDoc.id)
            .collection('submissions').doc(studentId).get();

          const submission = submissionDoc.exists ? submissionDoc.data() : null;

          homeworkList.push({
            id: hwDoc.id,
            title: hwData.title,
            dueDate: hwData.dueDate,
            createdAt: hwData.createdAt?.toDate?.()?.toISOString(),
            submission: submission ? {
              status: submission.status,
              submittedAt: submission.submittedAt?.toDate?.()?.toISOString(),
              score: submission.score,
              feedback: submission.feedback
            } : null
          });

          if (submission) {
            homeworkStats.submitted++;
            if (submission.status === 'graded') {
              homeworkStats.graded++;
              if (submission.score !== null && submission.score !== undefined) {
                homeworkStats.scores.push(submission.score);
              }
            }
          }
        } catch (e) {
          homeworkList.push({
            id: hwDoc.id,
            title: hwData.title,
            dueDate: hwData.dueDate,
            submission: null
          });
        }
      }

      // 평균 점수 계산
      if (homeworkStats.scores.length > 0) {
        homeworkStats.averageScore = Math.round(
          homeworkStats.scores.reduce((a, b) => a + b, 0) / homeworkStats.scores.length
        );
      }

      // 월별 출석률 추이
      const monthlyAttendance = {};
      attendanceRecords.forEach(record => {
        const month = record.date?.substring(0, 7);
        if (!month) return;

        if (!monthlyAttendance[month]) {
          monthlyAttendance[month] = { total: 0, present: 0, late: 0, absent: 0 };
        }
        monthlyAttendance[month].total++;
        monthlyAttendance[month][record.status]++;
      });

      const monthlyTrend = Object.entries(monthlyAttendance)
        .map(([month, data]) => ({
          month,
          rate: data.total > 0
            ? Math.round(((data.present + data.late) / data.total) * 100)
            : 0,
          ...data
        }))
        .sort((a, b) => a.month.localeCompare(b.month));

      return res.status(200).json({
        ok: true,
        report: {
          student: {
            id: studentInfo.id,
            name: studentInfo.studentName || studentInfo.name,
            grade: studentInfo.grade,
            school: studentInfo.school
          },
          classes: classInfo.map(c => ({
            id: c.id,
            name: c.name,
            teacherName: c.teacherName
          })),
          attendance: {
            summary: attendanceSummary,
            recent: attendanceRecords.slice(0, 20),
            monthlyTrend
          },
          homework: {
            summary: {
              total: homeworkStats.total,
              submitted: homeworkStats.submitted,
              submissionRate: homeworkStats.total > 0
                ? Math.round((homeworkStats.submitted / homeworkStats.total) * 100)
                : 0,
              averageScore: homeworkStats.averageScore
            },
            recent: homeworkList.slice(0, 10)
          },
          period: {
            months,
            startDate: startDateStr,
            endDate: new Date().toISOString().split('T')[0]
          }
        }
      });
    }

    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  } catch (error) {
    logError('Reports API error', error, { academyId, studentId });
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}
