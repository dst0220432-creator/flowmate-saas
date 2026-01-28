/**
 * SMS 발송 API
 * POST /api/academy/sms - 단체/개별 SMS 발송 (관리자만)
 */
import { db, collections, FieldValue, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, getTeacherClassIds } from '../_core/auth.js';
import { sendSMS } from '../_core/sms.js';
import { logError, logInfo, logWarn } from '../_core/logger.js';
import { checkRateLimitByIPAsync } from '../_core/rateLimiter.js';
import { isValidPhone, isValidDocumentId, validateArrayElements } from '../_core/validation.js';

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

  // 인증 확인
  const auth = await verifyToken(req);
  if (!auth.ok) {
    return res.status(401).json({ ok: false, error: auth.error || 'UNAUTHORIZED' });
  }

  const user = auth.user;
  if (!['superadmin', 'academy_admin'].includes(user.type)) {
    return res.status(403).json({ ok: false, error: 'ADMIN_ONLY', message: '관리자만 SMS를 발송할 수 있습니다' });
  }

  const academyId = user.academyId;
  if (!academyId && user.type !== 'superadmin') {
    return res.status(400).json({ ok: false, error: 'NO_ACADEMY_ID' });
  }

  // Rate Limiting (SMS 발송은 비용이 발생하므로 제한 필요)
  const rateLimitKey = `sms_bulk_${user.id}`;
  const rateLimitCheck = await checkRateLimitByIPAsync(req, 'sms');
  if (!rateLimitCheck.ok) {
    return res.status(429).json({
      ok: false,
      error: rateLimitCheck.error,
      message: 'SMS 발송 요청이 너무 많습니다. 잠시 후 다시 시도해주세요.',
      retryAfter: Math.ceil((rateLimitCheck.resetAt - Date.now()) / 1000),
    });
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch { body = {}; }
    }

    const {
      message,
      targetType = 'all', // 'all', 'class', 'individual'
      targetClassIds = [],
      targetPhones = [], // 개별 발송용
      title = ''
    } = body;

    if (!message) {
      return res.status(400).json({ ok: false, error: 'MISSING_MESSAGE', message: '메시지 내용을 입력해주세요' });
    }

    // 메시지 길이 검증 (SMS 최대 길이)
    if (message.length > 2000) {
      return res.status(400).json({
        ok: false,
        error: 'MESSAGE_TOO_LONG',
        message: '메시지는 2000자를 초과할 수 없습니다',
      });
    }

    // targetClassIds 배열 검증
    if (targetType === 'class' && targetClassIds.length > 0) {
      if (!Array.isArray(targetClassIds)) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_CLASS_IDS',
          message: 'targetClassIds는 배열이어야 합니다',
        });
      }

      const classIdValidation = validateArrayElements(
        targetClassIds,
        isValidDocumentId,
        { maxLength: 50 }
      );

      if (!classIdValidation.ok) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_CLASS_IDS',
          message: classIdValidation.error === 'ARRAY_TOO_LONG'
            ? '최대 50개 반까지 선택할 수 있습니다'
            : '유효하지 않은 반 ID가 포함되어 있습니다',
        });
      }
    }

    // targetPhones 배열 검증
    if (targetType === 'individual' && targetPhones.length > 0) {
      if (!Array.isArray(targetPhones)) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_PHONES',
          message: 'targetPhones는 배열이어야 합니다',
        });
      }

      const phoneValidation = validateArrayElements(
        targetPhones,
        isValidPhone,
        { maxLength: 100 }
      );

      if (!phoneValidation.ok) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_PHONES',
          message: phoneValidation.error === 'ARRAY_TOO_LONG'
            ? '최대 100명에게 개별 발송할 수 있습니다'
            : `유효하지 않은 전화번호가 포함되어 있습니다 (인덱스: ${phoneValidation.invalidIndexes?.join(', ')})`,
        });
      }
    }

    // 학원 정보 조회
    const academyDoc = await collections.academy(academyId).get();
    if (!academyDoc.exists) {
      return res.status(404).json({ ok: false, error: 'ACADEMY_NOT_FOUND' });
    }
    const academyName = academyDoc.data().name;

    // 발송 대상 전화번호 수집
    let phones = new Set();

    if (targetType === 'individual' && targetPhones.length > 0) {
      // 개별 발송
      targetPhones.forEach(p => phones.add(p.replace(/[^0-9]/g, '')));
    } else if (targetType === 'class' && targetClassIds.length > 0) {
      // 특정 반 학부모
      for (const classId of targetClassIds) {
        const enrollmentsSnap = await collections.enrollments(academyId)
          .where('classIds', 'array-contains', classId)
          .where('status', '==', 'active')
          .get();

        enrollmentsSnap.docs.forEach(doc => {
          const data = doc.data();
          if (data.parentPhone) {
            phones.add(data.parentPhone.replace(/[^0-9]/g, ''));
          }
        });
      }
    } else {
      // 전체 학부모
      const enrollmentsSnap = await collections.enrollments(academyId)
        .where('status', '==', 'active')
        .get();

      enrollmentsSnap.docs.forEach(doc => {
        const data = doc.data();
        if (data.parentPhone) {
          phones.add(data.parentPhone.replace(/[^0-9]/g, ''));
        }
      });
    }

    const phoneList = Array.from(phones);

    if (phoneList.length === 0) {
      return res.status(400).json({ ok: false, error: 'NO_RECIPIENTS', message: '발송 대상이 없습니다' });
    }

    // SMS 발송 (최대 100건씩 처리)
    const fullMessage = `[${academyName}] ${message}`;
    let successCount = 0;
    let failCount = 0;
    const errors = [];

    for (const phone of phoneList) {
      try {
        const result = await sendSMS(phone, fullMessage, { title });
        if (result.ok) {
          successCount++;
        } else {
          failCount++;
          errors.push({ phone, error: result.error });
        }
      } catch (err) {
        failCount++;
        errors.push({ phone, error: err.message });
      }
    }

    // SMS 발송 기록 저장
    await db.collection('academies').doc(academyId).collection('sms_logs').add({
      message: fullMessage,
      targetType,
      targetClassIds,
      totalCount: phoneList.length,
      successCount,
      failCount,
      sentBy: user.id,
      sentAt: FieldValue.serverTimestamp()
    });

    logInfo('Bulk SMS sent', {
      academyId,
      sentBy: user.id,
      targetType,
      totalCount: phoneList.length,
      successCount,
      failCount,
    });

    if (failCount > 0) {
      logWarn('SMS delivery failures', { academyId, failCount, errors: errors.slice(0, 5) });
    }

    return res.status(200).json({
      ok: true,
      totalCount: phoneList.length,
      successCount,
      failCount,
      message: `${successCount}건 발송 완료${failCount > 0 ? `, ${failCount}건 실패` : ''}`
    });

  } catch (error) {
    logError('SMS API error', error, { academyId, userId: auth.user?.id });
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}
