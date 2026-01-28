/**
 * 알림 API
 * GET /api/notifications - 내 알림 목록 조회
 * PATCH /api/notifications - 알림 읽음 처리
 */
import { db, collections, FieldValue, isFirebaseInitialized } from './_core/firebase.js';
import { verifyToken, UserType } from './_core/auth.js';
import { logError } from './_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, OPTIONS');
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

  if (!academyId) {
    return res.status(400).json({ ok: false, error: 'ACADEMY_ID_REQUIRED' });
  }

  try {
    const notificationsRef = db.collection('academies').doc(academyId).collection('notifications');

    // GET: 내 알림 목록 조회
    if (req.method === 'GET') {
      let query;

      if (user.type === UserType.STUDENT) {
        query = notificationsRef
          .where('recipientType', '==', 'student')
          .where('recipientId', '==', user.enrollmentId || user.studentId);
      } else if (user.type === UserType.PARENT) {
        query = notificationsRef
          .where('recipientType', '==', 'parent')
          .where('recipientPhone', '==', user.phone);
      } else {
        // 관리자/강사는 전체 알림 조회
        query = notificationsRef.orderBy('createdAt', 'desc').limit(50);
      }

      let notificationsSnap;
      try {
        notificationsSnap = await query.orderBy('createdAt', 'desc').limit(50).get();
      } catch (indexError) {
        // 인덱스 오류 시 전체 조회 후 필터링
        notificationsSnap = await notificationsRef.orderBy('createdAt', 'desc').limit(100).get();
      }

      let notifications = notificationsSnap.docs.map(doc => ({
        id: doc.id,
        ...doc.data(),
        createdAt: doc.data().createdAt?.toDate?.()?.toISOString() || null
      }));

      // 클라이언트 사이드 필터링 (인덱스 없을 경우)
      if (user.type === UserType.STUDENT) {
        const myId = user.enrollmentId || user.studentId;
        notifications = notifications.filter(n =>
          n.recipientType === 'student' && n.recipientId === myId
        );
      } else if (user.type === UserType.PARENT) {
        notifications = notifications.filter(n =>
          n.recipientType === 'parent' && n.recipientPhone === user.phone
        );
      }

      // 읽지 않은 알림 수
      const unreadCount = notifications.filter(n => !n.read).length;

      return res.status(200).json({
        ok: true,
        notifications: notifications.slice(0, 50),
        unreadCount
      });
    }

    // PATCH: 알림 읽음 처리
    if (req.method === 'PATCH') {
      const { notificationId, markAllRead } = req.body || {};

      if (markAllRead) {
        // 모든 알림 읽음 처리
        let query;
        if (user.type === UserType.STUDENT) {
          query = notificationsRef
            .where('recipientType', '==', 'student')
            .where('recipientId', '==', user.enrollmentId || user.studentId)
            .where('read', '==', false);
        } else if (user.type === UserType.PARENT) {
          query = notificationsRef
            .where('recipientType', '==', 'parent')
            .where('recipientPhone', '==', user.phone)
            .where('read', '==', false);
        }

        if (query) {
          try {
            const unreadSnap = await query.get();
            const batch = db.batch();
            unreadSnap.docs.forEach(doc => {
              batch.update(doc.ref, { read: true, readAt: FieldValue.serverTimestamp() });
            });
            await batch.commit();
          } catch (e) {
            // 인덱스 오류 시 개별 처리
            const allSnap = await notificationsRef.get();
            const batch = db.batch();
            allSnap.docs.forEach(doc => {
              const data = doc.data();
              const isMyNotif = user.type === UserType.STUDENT
                ? data.recipientType === 'student' && data.recipientId === (user.enrollmentId || user.studentId)
                : data.recipientType === 'parent' && data.recipientPhone === user.phone;

              if (isMyNotif && !data.read) {
                batch.update(doc.ref, { read: true, readAt: FieldValue.serverTimestamp() });
              }
            });
            await batch.commit();
          }
        }

        return res.status(200).json({ ok: true, message: '모든 알림을 읽음 처리했습니다' });
      }

      if (notificationId) {
        const notifRef = notificationsRef.doc(notificationId);
        await notifRef.update({
          read: true,
          readAt: FieldValue.serverTimestamp()
        });

        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ ok: false, error: 'MISSING_PARAMS' });
    }

    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  } catch (error) {
    logError('Notifications API error', error);
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}
