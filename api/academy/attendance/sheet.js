/**
 * 출석부 조회/수정 API (강사는 담당 반만)
 * GET /api/academy/attendance/sheet?month=YYYY-MM&classId=...
 * PATCH /api/academy/attendance/sheet
 */
import { db, collections, FieldValue, isFirebaseInitialized } from '../../_core/firebase.js';
import { verifyToken, canAccessClass } from '../../_core/auth.js';
import { logError } from '../../_core/logger.js';

// KST 헬퍼
function nowKST() {
  const d = new Date();
  const utc = d.getTime() + d.getTimezoneOffset() * 60000;
  return new Date(utc + 9 * 60 * 60000);
}

function nowKSTTime() {
  const k = nowKST();
  return `${String(k.getHours()).padStart(2, '0')}:${String(k.getMinutes()).padStart(2, '0')}`;
}

const KOR_WEEK = ['일', '월', '화', '수', '목', '금', '토'];

// 세션(수업일) 계산
function computeSessions(month, days = [], startTime = '17:00', holidays = []) {
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return [];
  const [y, m] = month.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  const setDays = new Set(days);
  const holi = new Set(holidays || []);
  const out = [];

  for (let d = 1; d <= lastDay; d++) {
    const dt = new Date(y, m - 1, d);
    const wd = KOR_WEEK[dt.getDay()];
    const ds = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

    if (setDays.has(wd) && !holi.has(ds)) {
      out.push({ id: `${ds}T${startTime}`, date: ds, weekday: wd, start: startTime });
    }
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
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

  if (req.method === 'GET') {
    return getSheet(req, res, academyId, user);
  }

  if (req.method === 'PATCH') {
    return patchSheet(req, res, academyId, user);
  }

  return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
}

async function getSheet(req, res, academyId, user) {
  const month = String(req.query?.month || '').trim();
  const classId = String(req.query?.classId || '').trim();

  if (!/^\d{4}-\d{2}$/.test(month)) {
    return res.status(400).json({ ok: false, error: 'INVALID_MONTH' });
  }

  if (!classId) {
    return res.status(400).json({ ok: false, error: 'NO_CLASS_ID' });
  }

  // 강사는 담당 반만 조회 가능
  const hasAccess = await canAccessClass(user, classId);
  if (!hasAccess) {
    return res.status(403).json({ ok: false, error: 'NOT_YOUR_CLASS', message: '담당 반이 아닙니다' });
  }

  try {
    // 반 정보 조회
    const classDoc = await collections.classes(academyId).doc(classId).get();
    if (!classDoc.exists) {
      return res.status(404).json({ ok: false, error: 'CLASS_NOT_FOUND' });
    }
    const classData = { id: classDoc.id, ...classDoc.data() };

    // 세션 계산
    const sessions = computeSessions(
      month,
      classData.days || [],
      classData.startTime || '17:00',
      classData.holidays || []
    );

    // 해당 반의 등록 학생 조회 (classIds 배열 사용)
    const enrollmentsSnap = await collections.enrollments(academyId)
      .where('classIds', 'array-contains', classId)
      .where('status', '==', 'active')
      .get();

    const students = [];
    // studentId → 배열 인덱스 맵 (O(1) 조회용)
    const studentIdxMap = new Map();

    for (const doc of enrollmentsSnap.docs) {
      const enrollment = doc.data();
      const idx = students.length;
      students.push({
        enrollmentId: doc.id,
        studentId: enrollment.studentId,
        name: enrollment.studentName,
        parentPhone: enrollment.parentPhone,
        cells: {}
      });
      // enrollmentId 기반 매핑 (studentId가 없는 경우 대비)
      studentIdxMap.set(doc.id, idx);
      if (enrollment.studentId) {
        studentIdxMap.set(enrollment.studentId, idx);
      }
    }

    // 출결 데이터 조회
    const attendanceSnap = await collections.attendance(academyId, month)
      .where('classId', '==', classId)
      .get();

    // 학생별 셀에 출결 데이터 매핑 (Map으로 O(1) 조회)
    for (const doc of attendanceSnap.docs) {
      const att = doc.data();
      const studentIdx = studentIdxMap.get(att.studentId);
      if (studentIdx !== undefined) {
        const sessionId = `${att.date}T${classData.startTime || '17:00'}`;
        students[studentIdx].cells[sessionId] = {
          status: att.status,
          time: att.time
        };
      }
    }

    return res.status(200).json({
      ok: true,
      month,
      class: classData,
      sessions,
      students
    });

  } catch (error) {
    logError('Get sheet error', error, { academyId, month, classId });
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}

async function patchSheet(req, res, academyId, user) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  const { month, classId, studentId, sessionId, update } = body || {};

  if (!/^\d{4}-\d{2}$/.test(month)) {
    return res.status(400).json({ ok: false, error: 'INVALID_MONTH' });
  }

  if (!classId || !studentId || !sessionId) {
    return res.status(400).json({ ok: false, error: 'MISSING_FIELDS' });
  }

  // 강사는 담당 반만 수정 가능
  const hasAccess = await canAccessClass(user, classId);
  if (!hasAccess) {
    return res.status(403).json({ ok: false, error: 'NOT_YOUR_CLASS', message: '담당 반이 아닙니다' });
  }

  const allowed = new Set(['present', 'late', 'absent', 'unknown']);
  if (update?.status && !allowed.has(update.status)) {
    return res.status(400).json({ ok: false, error: 'INVALID_STATUS' });
  }

  try {
    const date = sessionId.split('T')[0];
    const attendanceId = `${date}_${classId}_${studentId}`;
    const attendanceRef = collections.attendance(academyId, month).doc(attendanceId);

    const updateData = {
      date,
      classId,
      studentId,
      updatedAt: FieldValue.serverTimestamp()
    };

    if (update?.status) {
      updateData.status = update.status;
    }

    if (update?.time) {
      updateData.time = update.time;
    } else if (update?.status === 'present' || update?.status === 'late') {
      updateData.time = nowKSTTime();
    }

    await attendanceRef.set(updateData, { merge: true });

    return res.status(200).json({
      ok: true,
      month,
      classId,
      studentId,
      sessionId,
      cell: updateData
    });

  } catch (error) {
    logError('Patch sheet error', error, { academyId, month, classId, studentId });
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}
