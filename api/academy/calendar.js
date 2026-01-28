/**
 * 일정 캘린더 API
 * GET /api/academy/calendar - 일정 목록 조회
 * POST /api/academy/calendar - 일정 등록
 * PATCH /api/academy/calendar - 일정 수정
 * DELETE /api/academy/calendar?id=... - 일정 삭제
 *
 * 휴원일, 시험일, 특별 이벤트 등 학원 일정 관리
 */
import { db, collections, FieldValue, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken } from '../_core/auth.js';
import { logError, logInfo } from '../_core/logger.js';

// 이벤트 타입 정의
const EVENT_TYPES = {
  holiday: { label: '휴원', color: '#ef4444' },
  exam: { label: '시험', color: '#f59e0b' },
  event: { label: '행사', color: '#3b82f6' },
  meeting: { label: '회의', color: '#8b5cf6' },
  deadline: { label: '마감', color: '#ec4899' },
  other: { label: '기타', color: '#6b7280' },
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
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
  // 모든 인증된 사용자가 조회 가능, 수정은 관리자만
  const academyId = user.academyId;
  if (!academyId && user.type !== 'superadmin') {
    return res.status(400).json({ ok: false, error: 'NO_ACADEMY_ID' });
  }

  const isAdmin = ['superadmin', 'academy_admin'].includes(user.type);

  try {
    switch (req.method) {
      case 'GET':
        return handleGet(req, res, academyId);
      case 'POST':
        if (!isAdmin) {
          return res.status(403).json({ ok: false, error: 'ADMIN_ONLY' });
        }
        return handlePost(req, res, academyId, user);
      case 'PATCH':
        if (!isAdmin) {
          return res.status(403).json({ ok: false, error: 'ADMIN_ONLY' });
        }
        return handlePatch(req, res, academyId);
      case 'DELETE':
        if (!isAdmin) {
          return res.status(403).json({ ok: false, error: 'ADMIN_ONLY' });
        }
        return handleDelete(req, res, academyId);
      default:
        return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
    }
  } catch (error) {
    logError('Calendar API error', error);
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}

/**
 * 일정 목록 조회
 */
async function handleGet(req, res, academyId) {
  const { year, month, startDate, endDate, type } = req.query;

  let query = db.collection('academies').doc(academyId).collection('calendar');

  // 날짜 범위 필터
  if (startDate && endDate) {
    query = query
      .where('date', '>=', startDate)
      .where('date', '<=', endDate);
  } else if (year && month) {
    const start = `${year}-${month.padStart(2, '0')}-01`;
    const end = `${year}-${month.padStart(2, '0')}-31`;
    query = query
      .where('date', '>=', start)
      .where('date', '<=', end);
  } else {
    // 기본: 현재 월
    const now = new Date();
    const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const end = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-31`;
    query = query
      .where('date', '>=', start)
      .where('date', '<=', end);
  }

  const snapshot = await query.orderBy('date', 'asc').get();

  let events = snapshot.docs.map(doc => {
    const data = doc.data();
    return {
      id: doc.id,
      ...data,
      typeInfo: EVENT_TYPES[data.type] || EVENT_TYPES.other,
      createdAt: data.createdAt?.toDate?.()?.toISOString() || null,
      updatedAt: data.updatedAt?.toDate?.()?.toISOString() || null,
    };
  });

  // 타입 필터
  if (type) {
    events = events.filter(e => e.type === type);
  }

  // 휴원일 목록 (편의용)
  const holidays = events
    .filter(e => e.type === 'holiday')
    .map(e => e.date);

  return res.status(200).json({
    ok: true,
    events,
    holidays,
    eventTypes: EVENT_TYPES,
  });
}

/**
 * 일정 등록
 */
async function handlePost(req, res, academyId, user) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  const {
    title,
    date,
    endDate,
    type = 'other',
    description,
    classIds = [],
    isAllDay = true,
    startTime,
    endTime,
    recurring,
    color,
  } = body;

  if (!title || !date) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_FIELDS',
      message: '제목과 날짜를 입력해주세요',
    });
  }

  // 날짜 형식 검증 (YYYY-MM-DD)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_DATE',
      message: '날짜 형식이 올바르지 않습니다 (YYYY-MM-DD)',
    });
  }

  if (!Object.keys(EVENT_TYPES).includes(type)) {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_TYPE',
      message: `타입은 ${Object.keys(EVENT_TYPES).join(', ')} 중 하나여야 합니다`,
    });
  }

  const eventRef = db.collection('academies').doc(academyId).collection('calendar').doc();

  const eventData = {
    title,
    date,
    endDate: endDate || date, // 종료일 없으면 시작일과 동일
    type,
    description: description || '',
    classIds, // 특정 반만 해당하는 일정
    isAllDay,
    startTime: isAllDay ? null : startTime,
    endTime: isAllDay ? null : endTime,
    recurring: recurring || null, // { frequency: 'weekly', until: 'YYYY-MM-DD' }
    color: color || EVENT_TYPES[type]?.color || '#6b7280',
    createdBy: user.id,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  await eventRef.set(eventData);

  // 반복 일정 처리
  if (recurring && recurring.frequency && recurring.until) {
    await createRecurringEvents(academyId, eventData, recurring, eventRef.id);
  }

  logInfo('Calendar event created', { academyId, eventId: eventRef.id, title, type });

  return res.status(201).json({
    ok: true,
    eventId: eventRef.id,
    message: '일정이 등록되었습니다',
  });
}

/**
 * 반복 일정 생성
 */
async function createRecurringEvents(academyId, baseEvent, recurring, parentId) {
  const { frequency, until } = recurring;
  const batch = db.batch();

  let currentDate = new Date(baseEvent.date);
  const endDate = new Date(until);
  let count = 0;
  const maxEvents = 52; // 최대 52개 (1년)

  while (currentDate <= endDate && count < maxEvents) {
    // 다음 날짜 계산
    switch (frequency) {
      case 'daily':
        currentDate.setDate(currentDate.getDate() + 1);
        break;
      case 'weekly':
        currentDate.setDate(currentDate.getDate() + 7);
        break;
      case 'biweekly':
        currentDate.setDate(currentDate.getDate() + 14);
        break;
      case 'monthly':
        currentDate.setMonth(currentDate.getMonth() + 1);
        break;
      default:
        return;
    }

    if (currentDate > endDate) break;

    const eventRef = db.collection('academies').doc(academyId).collection('calendar').doc();
    const dateStr = currentDate.toISOString().split('T')[0];

    batch.set(eventRef, {
      ...baseEvent,
      date: dateStr,
      endDate: dateStr,
      parentEventId: parentId, // 원본 이벤트 참조
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    count++;
  }

  if (count > 0) {
    await batch.commit();
  }
}

/**
 * 일정 수정
 */
async function handlePatch(req, res, academyId) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  const { id, updateAll = false, ...updates } = body;

  if (!id) {
    return res.status(400).json({ ok: false, error: 'MISSING_ID' });
  }

  const eventRef = db.collection('academies').doc(academyId).collection('calendar').doc(id);
  const eventDoc = await eventRef.get();

  if (!eventDoc.exists) {
    return res.status(404).json({ ok: false, error: 'EVENT_NOT_FOUND' });
  }

  // 허용된 필드만 업데이트
  const allowedFields = [
    'title', 'date', 'endDate', 'type', 'description',
    'classIds', 'isAllDay', 'startTime', 'endTime', 'color'
  ];
  const updateData = { updatedAt: FieldValue.serverTimestamp() };

  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      updateData[field] = updates[field];
    }
  }

  await eventRef.update(updateData);

  // 반복 일정 전체 수정
  if (updateAll) {
    const eventData = eventDoc.data();
    if (eventData.parentEventId || !eventData.recurring) {
      // 원본이 아니거나 반복 일정이 아니면 무시
    } else {
      // 자식 이벤트들도 업데이트
      const childEvents = await db.collection('academies').doc(academyId)
        .collection('calendar')
        .where('parentEventId', '==', id)
        .get();

      const batch = db.batch();
      childEvents.docs.forEach(doc => {
        batch.update(doc.ref, {
          title: updateData.title || eventData.title,
          type: updateData.type || eventData.type,
          description: updateData.description || eventData.description,
          classIds: updateData.classIds || eventData.classIds,
          color: updateData.color || eventData.color,
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
      await batch.commit();
    }
  }

  return res.status(200).json({ ok: true, message: '일정이 수정되었습니다' });
}

/**
 * 일정 삭제
 */
async function handleDelete(req, res, academyId) {
  const { id, deleteAll } = req.query;

  if (!id) {
    return res.status(400).json({ ok: false, error: 'MISSING_ID' });
  }

  const eventRef = db.collection('academies').doc(academyId).collection('calendar').doc(id);
  const eventDoc = await eventRef.get();

  if (!eventDoc.exists) {
    return res.status(404).json({ ok: false, error: 'EVENT_NOT_FOUND' });
  }

  // 반복 일정 전체 삭제
  if (deleteAll === 'true') {
    const eventData = eventDoc.data();
    const parentId = eventData.parentEventId || id;

    // 원본 및 모든 자식 이벤트 삭제
    const batch = db.batch();

    // 원본 삭제
    const parentRef = db.collection('academies').doc(academyId).collection('calendar').doc(parentId);
    batch.delete(parentRef);

    // 자식 이벤트 삭제
    const childEvents = await db.collection('academies').doc(academyId)
      .collection('calendar')
      .where('parentEventId', '==', parentId)
      .get();

    childEvents.docs.forEach(doc => {
      batch.delete(doc.ref);
    });

    await batch.commit();

    logInfo('Calendar recurring events deleted', { academyId, parentId, count: childEvents.size + 1 });
  } else {
    await eventRef.delete();
    logInfo('Calendar event deleted', { academyId, eventId: id });
  }

  return res.status(200).json({ ok: true, message: '일정이 삭제되었습니다' });
}
