/**
 * 출결 통계 API
 * /api/academy/attendance/stats
 *
 * GET: 출결 통계 조회
 */
import { db, collections, isFirebaseInitialized } from '../../_core/firebase.js';
import { verifyToken, UserType } from '../../_core/auth.js';
import { logError } from '../../_core/logger.js';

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

  const user = authResult.user;

  // 학원 관리자 또는 강사만 접근 가능
  if (![UserType.ACADEMY_ADMIN, UserType.TEACHER, UserType.SUPERADMIN].includes(user.type)) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '접근 권한이 없습니다',
    });
  }

  const academyId = req.query.academyId || user.academyId;
  if (!academyId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ACADEMY_ID',
      message: '학원 ID가 필요합니다',
    });
  }

  const { period = 'month', classId } = req.query;

  try {
    // 기간 설정
    const now = new Date();
    let startDate, endDate;

    switch (period) {
      case 'week':
        startDate = new Date(now);
        startDate.setDate(startDate.getDate() - 7);
        endDate = now;
        break;
      case 'month':
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        endDate = now;
        break;
      case 'year':
        startDate = new Date(now.getFullYear(), 0, 1);
        endDate = now;
        break;
      default:
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        endDate = now;
    }

    // 현재 월 출석부 조회
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const sheetsRef = db.collection('academies').doc(academyId)
      .collection('attendance').doc(monthKey)
      .collection('sheets');

    let sheetsQuery = sheetsRef;
    if (classId) {
      // 특정 반만 조회 - 문서 ID로 직접 조회
      const sheetDoc = await sheetsRef.doc(classId).get();
      if (!sheetDoc.exists) {
        return res.status(200).json({
          ok: true,
          period: { start: startDate.toISOString(), end: endDate.toISOString(), label: period },
          summary: { total: 0, present: 0, late: 0, absent: 0, rate: 0 },
          byClass: [],
          byDay: [],
          recentAbsent: [],
        });
      }

      const sheetData = sheetDoc.data();
      const students = sheetData.students || [];
      const sessions = sheetData.sessions || [];

      let total = 0, present = 0, late = 0, absent = 0;

      students.forEach(student => {
        const cells = student.cells || {};
        Object.values(cells).forEach(cell => {
          total++;
          if (cell.status === 'present') present++;
          else if (cell.status === 'late') late++;
          else if (cell.status === 'absent') absent++;
        });
      });

      const rate = total > 0 ? Math.round(((present + late) / total) * 100) : 0;

      return res.status(200).json({
        ok: true,
        period: { start: startDate.toISOString(), end: endDate.toISOString(), label: period },
        summary: { total, present, late, absent, rate },
        byClass: [{
          classId,
          className: sheetData.className || '반 이름',
          total, present, late, absent, rate,
          studentCount: students.length,
        }],
        byDay: [],
        recentAbsent: [],
      });
    }

    // 전체 반 통계
    const sheetsSnapshot = await sheetsRef.get();

    let totalRecords = 0;
    let presentCount = 0;
    let lateCount = 0;
    let absentCount = 0;
    const byClass = [];
    const recentAbsent = [];

    for (const doc of sheetsSnapshot.docs) {
      const sheetData = doc.data();
      const students = sheetData.students || [];
      const sessions = sheetData.sessions || [];

      let classTotal = 0, classPresent = 0, classLate = 0, classAbsent = 0;

      students.forEach(student => {
        const cells = student.cells || {};
        Object.entries(cells).forEach(([sessionId, cell]) => {
          classTotal++;
          totalRecords++;

          if (cell.status === 'present') {
            classPresent++;
            presentCount++;
          } else if (cell.status === 'late') {
            classLate++;
            lateCount++;
          } else if (cell.status === 'absent') {
            classAbsent++;
            absentCount++;

            // 최근 결석 수집
            const session = sessions.find(s => s.id === sessionId);
            if (session) {
              recentAbsent.push({
                studentId: student.studentId,
                studentName: student.name,
                classId: doc.id,
                className: sheetData.className,
                date: session.date,
              });
            }
          }
        });
      });

      const classRate = classTotal > 0 ? Math.round(((classPresent + classLate) / classTotal) * 100) : 0;

      byClass.push({
        classId: doc.id,
        className: sheetData.className || doc.id,
        total: classTotal,
        present: classPresent,
        late: classLate,
        absent: classAbsent,
        rate: classRate,
        studentCount: students.length,
      });
    }

    const overallRate = totalRecords > 0 ? Math.round(((presentCount + lateCount) / totalRecords) * 100) : 0;

    // 최근 결석 정렬 (날짜 내림차순)
    recentAbsent.sort((a, b) => new Date(b.date) - new Date(a.date));

    return res.status(200).json({
      ok: true,
      period: {
        start: startDate.toISOString(),
        end: endDate.toISOString(),
        label: period,
        monthKey,
      },
      summary: {
        total: totalRecords,
        present: presentCount,
        late: lateCount,
        absent: absentCount,
        rate: overallRate,
      },
      byClass: byClass.sort((a, b) => b.studentCount - a.studentCount),
      recentAbsent: recentAbsent.slice(0, 10),
    });
  } catch (error) {
    logError('Attendance stats error', error, { academyId, period, classId });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}
