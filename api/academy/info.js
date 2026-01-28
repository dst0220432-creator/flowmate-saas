/**
 * 학원 정보 API
 * GET /api/academy/info - 학원 정보 조회
 * PATCH /api/academy/info - 학원 정보 수정 (관리자만)
 */
import { db, collections, FieldValue, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken } from '../_core/auth.js';
import { logError } from '../_core/logger.js';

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
    return res.status(401).json({ ok: false, error: auth.error || 'UNAUTHORIZED' });
  }

  const user = auth.user;
  if (!['superadmin', 'academy_admin', 'teacher'].includes(user.type)) {
    return res.status(403).json({ ok: false, error: 'NOT_AUTHORIZED' });
  }

  const academyId = req.query.academyId || user.academyId;
  if (!academyId && user.type !== 'superadmin') {
    return res.status(400).json({ ok: false, error: 'NO_ACADEMY_ID' });
  }

  try {
    if (req.method === 'GET') {
      // 학원 정보 조회
      const academyDoc = await collections.academy(academyId).get();

      if (!academyDoc.exists) {
        return res.status(404).json({ ok: false, error: 'ACADEMY_NOT_FOUND' });
      }

      const academyData = academyDoc.data();

      // 통계 정보 조회
      const [staffSnap, classesSnap, enrollmentsSnap] = await Promise.all([
        collections.staff(academyId).where('status', '==', 'active').get(),
        collections.classes(academyId).where('isActive', '==', true).get(),
        collections.enrollments(academyId).where('status', '==', 'active').get(),
      ]);

      return res.status(200).json({
        ok: true,
        academy: {
          id: academyDoc.id,
          code: academyData.code,
          name: academyData.name,
          phone: academyData.phone,
          email: academyData.email || '',
          address: academyData.address,
          branding: academyData.branding || {},
          notifications: academyData.notifications || {
            attendance: true,
            late: true,
            absent: true,
            payment: true,
          },
          attendanceSettings: academyData.attendanceSettings || {
            lateThreshold: 10,
            absentThreshold: 30,
          },
          defaults: academyData.defaults || {
            defaultDueDay: 10,
            autoAssignTuition: false,
            autoSendInvoice: false,
            autoSendReminder: false,
            reminderDays: 7,
            usePayssam: true,
          },
          smsTemplates: academyData.smsTemplates || {},
          subscription: academyData.subscription || {},
          aiCredits: academyData.aiCredits || 0,
          createdAt: academyData.createdAt,
        },
        stats: {
          staffCount: staffSnap.size,
          classCount: classesSnap.size,
          studentCount: enrollmentsSnap.size,
        },
      });
    }

    if (req.method === 'PATCH') {
      // 학원 정보 수정 (관리자만)
      if (user.type !== 'academy_admin' && user.type !== 'superadmin') {
        return res.status(403).json({ ok: false, error: 'ADMIN_ONLY' });
      }

      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { body = {}; }
      }

      const updateData = {
        updatedAt: FieldValue.serverTimestamp(),
      };

      // 허용된 필드만 업데이트
      const allowedFields = ['name', 'phone', 'address', 'email'];
      for (const field of allowedFields) {
        if (body[field] !== undefined) {
          updateData[field] = body[field];
        }
      }

      // 기존 데이터 가져오기 (병합용)
      const academyDoc = await collections.academy(academyId).get();
      const existingData = academyDoc.exists ? academyDoc.data() : {};

      // 브랜딩 정보 (중첩 객체)
      if (body.branding) {
        const branding = {};
        const brandingFields = ['primaryColor', 'secondaryColor', 'logoUrl', 'bannerUrl', 'theme', 'footerText'];
        for (const field of brandingFields) {
          if (body.branding[field] !== undefined) {
            branding[field] = body.branding[field];
          }
        }
        if (Object.keys(branding).length > 0) {
          updateData.branding = { ...(existingData.branding || {}), ...branding };
        }
      }

      // 알림 설정
      if (body.notifications) {
        const notifications = {};
        const notificationFields = ['attendance', 'late', 'absent', 'payment'];
        for (const field of notificationFields) {
          if (body.notifications[field] !== undefined) {
            notifications[field] = body.notifications[field];
          }
        }
        if (Object.keys(notifications).length > 0) {
          updateData.notifications = { ...(existingData.notifications || {}), ...notifications };
        }
      }

      // 출결 설정
      if (body.attendanceSettings) {
        const attendanceSettings = {};
        const attendanceFields = ['lateThreshold', 'absentThreshold'];
        for (const field of attendanceFields) {
          if (body.attendanceSettings[field] !== undefined) {
            attendanceSettings[field] = parseInt(body.attendanceSettings[field], 10);
          }
        }
        if (Object.keys(attendanceSettings).length > 0) {
          updateData.attendanceSettings = { ...(existingData.attendanceSettings || {}), ...attendanceSettings };
        }
      }

      // 기본값 설정 (자동화/편의 기능)
      if (body.defaults) {
        const defaults = {};
        const defaultFields = [
          'defaultDueDay',        // 기본 납부일 (매월 N일)
          'autoAssignTuition',    // 수강료 자동 배정
          'autoSendInvoice',      // 청구서 자동 발송
          'autoSendReminder',     // 미납 독촉 자동 발송
          'reminderDays',         // 독촉 발송 기준일
          'usePayssam',           // 결제선생 사용 여부
        ];
        for (const field of defaultFields) {
          if (body.defaults[field] !== undefined) {
            defaults[field] = body.defaults[field];
          }
        }
        if (Object.keys(defaults).length > 0) {
          updateData.defaults = { ...(existingData.defaults || {}), ...defaults };
        }
      }

      // SMS 템플릿
      if (body.smsTemplates) {
        const templates = {};
        const templateFields = ['attendance', 'late', 'absent', 'invoice', 'reminder', 'paymentComplete'];
        for (const field of templateFields) {
          if (body.smsTemplates[field] !== undefined) {
            templates[field] = body.smsTemplates[field];
          }
        }
        if (Object.keys(templates).length > 0) {
          updateData.smsTemplates = { ...(existingData.smsTemplates || {}), ...templates };
        }
      }

      await collections.academy(academyId).update(updateData);

      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });

  } catch (error) {
    logError('Academy info API error', error, { academyId });
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}
