/**
 * 데이터 내보내기 API
 * GET /api/academy/export?type=students|attendance|payments
 *
 * CSV 형식으로 데이터 내보내기 (엑셀 호환)
 */
import { collections, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, getTeacherClassIds } from '../_core/auth.js';
import { logError, logInfo } from '../_core/logger.js';

/**
 * CSV 이스케이프 처리
 */
function escapeCSV(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * 배열을 CSV 문자열로 변환
 */
function toCSV(headers, rows) {
  const headerLine = headers.map(escapeCSV).join(',');
  const dataLines = rows.map(row =>
    headers.map(h => escapeCSV(row[h])).join(',')
  );
  // BOM 추가 (엑셀 한글 호환)
  return '\uFEFF' + [headerLine, ...dataLines].join('\n');
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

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
  if (!['superadmin', 'academy_admin'].includes(user.type)) {
    return res.status(403).json({ ok: false, error: 'ADMIN_ONLY' });
  }

  const academyId = user.academyId;
  if (!academyId && user.type !== 'superadmin') {
    return res.status(400).json({ ok: false, error: 'NO_ACADEMY_ID' });
  }

  try {
    const { type, month, classId, status } = req.query;

    if (!type || !['students', 'attendance', 'payments'].includes(type)) {
      return res.status(400).json({
        ok: false,
        error: 'INVALID_TYPE',
        message: 'type은 students, attendance, payments 중 하나여야 합니다',
      });
    }

    let csv = '';
    let filename = '';

    switch (type) {
      case 'students':
        ({ csv, filename } = await exportStudents(academyId, { classId, status }));
        break;
      case 'attendance':
        ({ csv, filename } = await exportAttendance(academyId, { month, classId }));
        break;
      case 'payments':
        ({ csv, filename } = await exportPayments(academyId, { month, status }));
        break;
    }

    logInfo('Data exported', { academyId, type, userId: user.id });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(csv);

  } catch (error) {
    logError('Export error', error);
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}

/**
 * 학생 목록 내보내기
 */
async function exportStudents(academyId, filters) {
  let query = collections.enrollments(academyId);

  if (filters.status && filters.status !== 'all') {
    query = query.where('status', '==', filters.status);
  }

  const snapshot = await query.get();

  // 반 정보 조회
  const classesSnap = await collections.classes(academyId).get();
  const classMap = {};
  classesSnap.docs.forEach(doc => {
    classMap[doc.id] = doc.data().name;
  });

  const rows = snapshot.docs.map(doc => {
    const data = doc.data();
    const classNames = (data.classIds || [])
      .map(cid => classMap[cid] || cid)
      .join(', ');

    return {
      '학생ID': doc.id,
      '로컬ID': data.localId || '',
      '이름': data.studentName || '',
      '학부모전화': formatPhone(data.parentPhone),
      '반': classNames,
      '학년': data.grade || '',
      '학교': data.school || '',
      '생년월일': data.birth || '',
      '상태': data.status === 'active' ? '재원' : data.status === 'inactive' ? '퇴원' : data.status,
      '메모': data.memo || '',
      '등록일': formatDate(data.createdAt),
    };
  });

  // 이름순 정렬
  rows.sort((a, b) => (a['이름'] || '').localeCompare(b['이름'] || '', 'ko'));

  const headers = ['학생ID', '로컬ID', '이름', '학부모전화', '반', '학년', '학교', '생년월일', '상태', '메모', '등록일'];
  const csv = toCSV(headers, rows);
  const filename = `students_${academyId}_${new Date().toISOString().split('T')[0]}.csv`;

  return { csv, filename };
}

/**
 * 출결 데이터 내보내기
 */
async function exportAttendance(academyId, filters) {
  const targetMonth = filters.month || new Date().toISOString().slice(0, 7);

  const snapshot = await collections.attendance(academyId, targetMonth).get();

  // 반 정보 조회
  const classesSnap = await collections.classes(academyId).get();
  const classMap = {};
  classesSnap.docs.forEach(doc => {
    classMap[doc.id] = doc.data().name;
  });

  let rows = snapshot.docs.map(doc => {
    const data = doc.data();
    return {
      '날짜': data.date || '',
      '시간': data.time || '',
      '학생이름': data.studentName || '',
      '반': classMap[data.classId] || data.classId || '',
      '상태': translateStatus(data.status),
      '출처': data.source === 'tablet' ? '태블릿' : data.source === 'admin' ? '관리자' : data.source || '',
    };
  });

  // 반 필터
  if (filters.classId) {
    rows = rows.filter(r => r['반'] === classMap[filters.classId]);
  }

  // 날짜순 정렬
  rows.sort((a, b) => {
    const dateCompare = (a['날짜'] || '').localeCompare(b['날짜'] || '');
    if (dateCompare !== 0) return dateCompare;
    return (a['시간'] || '').localeCompare(b['시간'] || '');
  });

  const headers = ['날짜', '시간', '학생이름', '반', '상태', '출처'];
  const csv = toCSV(headers, rows);
  const filename = `attendance_${academyId}_${targetMonth}.csv`;

  return { csv, filename };
}

/**
 * 결제 데이터 내보내기
 */
async function exportPayments(academyId, filters) {
  let query = collections.invoices(academyId);

  if (filters.month) {
    query = query.where('month', '==', filters.month);
  }

  const snapshot = await query.get();

  let rows = snapshot.docs.map(doc => {
    const data = doc.data();
    return {
      '청구서ID': doc.id,
      '월': data.month || '',
      '학생이름': data.studentName || '',
      '금액': data.totalAmount || 0,
      '할인': data.discountTotal || 0,
      '최종금액': (data.totalAmount || 0) - (data.discountTotal || 0),
      '상태': translatePaymentStatus(data.status),
      '납부일': formatDate(data.paidAt),
      '결제방법': data.paymentMethod || '',
      '생성일': formatDate(data.createdAt),
    };
  });

  // 상태 필터
  if (filters.status) {
    const statusMap = { paid: '완료', unpaid: '미납', pending: '대기' };
    rows = rows.filter(r => r['상태'] === statusMap[filters.status]);
  }

  // 월/이름순 정렬
  rows.sort((a, b) => {
    const monthCompare = (b['월'] || '').localeCompare(a['월'] || '');
    if (monthCompare !== 0) return monthCompare;
    return (a['학생이름'] || '').localeCompare(b['학생이름'] || '', 'ko');
  });

  const headers = ['청구서ID', '월', '학생이름', '금액', '할인', '최종금액', '상태', '납부일', '결제방법', '생성일'];
  const csv = toCSV(headers, rows);
  const targetMonth = filters.month || 'all';
  const filename = `payments_${academyId}_${targetMonth}.csv`;

  return { csv, filename };
}

// 헬퍼 함수들
function formatPhone(phone) {
  if (!phone) return '';
  const clean = phone.replace(/[^0-9]/g, '');
  if (clean.length === 11) {
    return `${clean.slice(0, 3)}-${clean.slice(3, 7)}-${clean.slice(7)}`;
  }
  return phone;
}

function formatDate(timestamp) {
  if (!timestamp) return '';
  try {
    const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return date.toISOString().split('T')[0];
  } catch {
    return '';
  }
}

function translateStatus(status) {
  const map = {
    present: '출석',
    late: '지각',
    absent: '결석',
    excused: '공결',
    makeup: '보강',
  };
  return map[status] || status || '';
}

function translatePaymentStatus(status) {
  const map = {
    paid: '완료',
    pending: '대기',
    sent: '발송됨',
    overdue: '연체',
    cancelled: '취소',
    refunded: '환불',
  };
  return map[status] || status || '미납';
}
