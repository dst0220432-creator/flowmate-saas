/**
 * 출결 태깅 API
 * POST /api/academy/attendance/tag
 *
 * 태블릿/관리자 출결 태깅
 */
import { db, collections, FieldValue, isFirebaseInitialized } from '../../_core/firebase.js';
import { verifyToken } from '../../_core/auth.js';
import { sendAttendanceSMS } from '../../_core/sms.js';
import { logError, logInfo, logWarn } from '../../_core/logger.js';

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

function normalizePhone(raw) {
  const d = String(raw || '').replace(/\D+/g, '');
  if (!d) return '';
  let x = d.replace(/^00?82/, '82');
  if (x.startsWith('82')) {
    x = x.slice(2);
    if (!x.startsWith('0')) x = '0' + x;
  }
  if (/^10\d{8}$/.test(x)) x = '0' + x;
  return x;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  if (!isFirebaseInitialized()) {
    return res.status(500).json({ ok: false, error: 'SERVER_CONFIG_ERROR' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  const {
    academyId,
    classId,
    studentId,
    enrollmentId,
    date,
    time,
    source = 'tablet',
    sendSms = true
  } = body || {};

  if (!academyId || !classId || !studentId) {
    return res.status(400).json({ ok: false, error: 'MISSING_FIELDS' });
  }

  // 태블릿 요청은 인증 없이 허용, 관리자 요청은 인증 필요
  if (source !== 'tablet') {
    const auth = await verifyToken(req);
    if (!auth.ok) {
      return res.status(401).json({ ok: false, error: 'UNAUTHORIZED' });
    }
  }

  try {
    // 반 정보 조회
    const classDoc = await collections.classes(academyId).doc(classId).get();
    if (!classDoc.exists) {
      return res.status(404).json({ ok: false, error: 'CLASS_NOT_FOUND' });
    }
    const classData = classDoc.data();

    // 등록 정보 조회
    let enrollment = null;
    if (enrollmentId) {
      const enrollmentDoc = await collections.enrollments(academyId).doc(enrollmentId).get();
      if (enrollmentDoc.exists) {
        enrollment = { id: enrollmentDoc.id, ...enrollmentDoc.data() };
      }
    } else {
      // enrollmentId로 찾기 (studentId는 enrollment 문서 ID)
      const enrollmentDoc = await collections.enrollments(academyId).doc(studentId).get();
      if (enrollmentDoc.exists) {
        const data = enrollmentDoc.data();
        // 해당 반에 속해 있는지 확인
        if (data.classIds?.includes(classId) && data.status === 'active') {
          enrollment = { id: enrollmentDoc.id, ...data };
        }
      }
    }

    if (!enrollment) {
      return res.status(404).json({ ok: false, error: 'ENROLLMENT_NOT_FOUND' });
    }

    // 날짜/시간 처리
    const tagDate = date || nowKST().toISOString().split('T')[0];
    const tagTime = time || nowKSTTime();

    // 수업 시작 시간과 비교하여 출결 상태 결정
    const [sh, sm] = (classData.startTime || '17:00').split(':').map(Number);
    const [th, tm] = tagTime.split(':').map(Number);
    const startMin = sh * 60 + sm;
    const tagMin = th * 60 + tm;
    const delta = tagMin - startMin;

    let status = 'unknown';
    if (delta >= -60 && delta <= 15) {
      status = 'present';
    } else if (delta > 15 && delta <= 30) {
      status = 'late';
    } else if (delta > 30) {
      if (source === 'tablet') {
        return res.status(403).json({ ok: false, error: 'TOO_LATE', message: '관리자 승인 필요' });
      }
      status = 'absent';
    } else {
      if (source === 'tablet') {
        return res.status(403).json({ ok: false, error: 'TOO_EARLY', message: '수업 시작 60분 전부터 태깅 가능' });
      }
      status = 'present';
    }

    // 출결 기록 저장
    const month = tagDate.slice(0, 7); // YYYY-MM
    const attendanceRef = collections.attendance(academyId, month);
    const attendanceId = `${tagDate}_${classId}_${studentId}`;
    const attendanceDocRef = attendanceRef.doc(attendanceId);

    // 중복 출석 체크 (데이터 무결성)
    const existingAttendance = await attendanceDocRef.get();
    let isUpdate = false;
    let previousRecord = null;

    if (existingAttendance.exists) {
      previousRecord = existingAttendance.data();

      // 태블릿에서 중복 태깅 시 경고 반환 (관리자는 수정 가능)
      if (source === 'tablet') {
        return res.status(409).json({
          ok: false,
          error: 'ALREADY_TAGGED',
          message: `이미 ${previousRecord.time}에 출석 처리되었습니다 (${previousRecord.status === 'present' ? '출석' : previousRecord.status === 'late' ? '지각' : '결석'})`,
          existingRecord: {
            time: previousRecord.time,
            status: previousRecord.status,
          },
        });
      }

      // 관리자/웹에서의 수정은 허용하되 이력 기록
      isUpdate = true;
    }

    const attendanceData = {
      date: tagDate,
      time: tagTime,
      classId,
      studentId,
      enrollmentId: enrollment.id,
      studentName: enrollment.studentName,
      status,
      source,
      ...(isUpdate ? {
        // 수정 시 이전 기록 보존
        previousRecord: {
          time: previousRecord.time,
          status: previousRecord.status,
          source: previousRecord.source,
          updatedAt: previousRecord.updatedAt,
        },
        modifiedBy: source === 'tablet' ? 'tablet' : 'admin',
        modifiedAt: FieldValue.serverTimestamp(),
      } : {
        createdAt: FieldValue.serverTimestamp(),
      }),
      updatedAt: FieldValue.serverTimestamp()
    };

    await attendanceDocRef.set(attendanceData);

    logInfo('Attendance recorded', {
      academyId,
      classId,
      studentId,
      studentName: enrollment.studentName,
      date: tagDate,
      time: tagTime,
      status,
      source,
    });

    // SMS 발송
    let smsResult = null;
    if (sendSms && enrollment.parentPhone) {
      const parentPhone = normalizePhone(enrollment.parentPhone);
      if (parentPhone) {
        // 학원 정보 조회
        const academyDoc = await collections.academies().doc(academyId).get();
        const academyName = academyDoc.exists ? academyDoc.data().name : 'Flow Mate';

        smsResult = await sendAttendanceSMS(
          parentPhone,
          enrollment.studentName,
          status,
          tagTime,
          academyName
        );
      }
    }

    return res.status(200).json({
      ok: true,
      date: tagDate,
      time: tagTime,
      status,
      studentName: enrollment.studentName,
      smsResult
    });

  } catch (error) {
    logError('Attendance tag error', error, { academyId, classId, studentId });
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}
