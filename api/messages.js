/**
 * 메시지 API
 * /api/messages
 *
 * GET: 메시지 목록 조회
 * POST: 메시지 전송
 * PATCH: 메시지 읽음 처리
 */
import { db, collections, isFirebaseInitialized, FieldValue } from './_core/firebase.js';
import { verifyToken, UserType } from './_core/auth.js';
import { logError, logWarn } from './_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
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
    // GET: 메시지 목록/대화 조회
    if (req.method === 'GET') {
      const { conversationId, role } = req.query;

      // 특정 대화 조회
      if (conversationId) {
        const messagesSnapshot = await db.collection('academies').doc(academyId)
          .collection('messages')
          .where('conversationId', '==', conversationId)
          .orderBy('createdAt', 'asc')
          .get();

        const messages = messagesSnapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data(),
          createdAt: doc.data().createdAt?.toDate?.()?.toISOString(),
        }));

        return res.status(200).json({ ok: true, messages });
      }

      // 대화 목록 조회 (인덱스 없이도 동작하도록 수정)
      let conversationsQuery = db.collection('academies').doc(academyId)
        .collection('conversations');

      let conversationsSnapshot;
      try {
        // 역할별 필터링
        if (user.type === UserType.PARENT) {
          conversationsQuery = conversationsQuery.where('parentId', '==', user.parentId);
        } else if (user.type === UserType.TEACHER) {
          conversationsQuery = conversationsQuery.where('teacherId', '==', user.staffId || user.teacherId || user.id);
        } else if (user.type === UserType.STUDENT) {
          conversationsQuery = conversationsQuery.where('studentId', '==', user.enrollmentId || user.studentId);
        }

        conversationsSnapshot = await conversationsQuery
          .orderBy('updatedAt', 'desc')
          .limit(50)
          .get();
      } catch (indexError) {
        // 인덱스 오류 시 필터링 없이 전체 조회 후 애플리케이션에서 필터링
        logWarn('Index not available, falling back to client-side filtering', { error: indexError.message });
        conversationsSnapshot = await db.collection('academies').doc(academyId)
          .collection('conversations')
          .limit(100)
          .get();
      }

      let conversations = conversationsSnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data(),
        updatedAt: doc.data().updatedAt?.toDate?.()?.toISOString(),
        createdAt: doc.data().createdAt?.toDate?.()?.toISOString(),
      }));

      // 애플리케이션 레벨 필터링 (인덱스 폴백 시)
      if (user.type === UserType.PARENT) {
        conversations = conversations.filter(c => c.parentId === user.parentId);
      } else if (user.type === UserType.TEACHER) {
        const teacherId = user.staffId || user.teacherId || user.id;
        conversations = conversations.filter(c => c.teacherId === teacherId);
      } else if (user.type === UserType.STUDENT) {
        const studentId = user.enrollmentId || user.studentId;
        conversations = conversations.filter(c => c.studentId === studentId);
      }

      // 최신순 정렬
      conversations.sort((a, b) => {
        const dateA = new Date(a.updatedAt || a.createdAt || 0);
        const dateB = new Date(b.updatedAt || b.createdAt || 0);
        return dateB - dateA;
      });

      return res.status(200).json({ ok: true, conversations: conversations.slice(0, 50) });
    }

    // POST: 메시지 전송
    if (req.method === 'POST') {
      const { recipientId, recipientType, studentId, content, conversationId } = req.body;

      if (!content || !content.trim()) {
        return res.status(400).json({ ok: false, error: 'CONTENT_REQUIRED' });
      }

      let convId = conversationId;
      let convRef;

      // 기존 대화가 없으면 새로 생성
      if (!convId) {
        if (!recipientId || !studentId) {
          return res.status(400).json({ ok: false, error: 'RECIPIENT_AND_STUDENT_REQUIRED' });
        }

        // 기존 대화 찾기
        const existingConv = await db.collection('academies').doc(academyId)
          .collection('conversations')
          .where('studentId', '==', studentId)
          .where('participants', 'array-contains', user.id)
          .limit(1)
          .get();

        if (!existingConv.empty) {
          convId = existingConv.docs[0].id;
          convRef = existingConv.docs[0].ref;
        } else {
          // 학생 정보 조회
          const studentDoc = await collections.enrollments(academyId).doc(studentId).get();
          const studentName = studentDoc.exists ? studentDoc.data().studentName : '학생';

          // 새 대화 생성
          let senderName = user.name;
          if (!senderName) {
            if (user.type === UserType.PARENT) senderName = '학부모';
            else if (user.type === UserType.STUDENT) senderName = '학생';
            else senderName = '선생님';
          }
          const recipientName = recipientType === 'teacher' ? '선생님' : '학부모';

          const convData = {
            studentId,
            studentName,
            participants: [user.id, recipientId],
            parentId: user.type === UserType.PARENT ? user.parentId : (recipientType === 'parent' ? recipientId : null),
            teacherId: user.type === UserType.TEACHER ? (user.staffId || user.id) : (recipientType === 'teacher' ? recipientId : null),
            parentName: user.type === UserType.PARENT ? senderName : recipientName,
            teacherName: user.type === UserType.TEACHER ? senderName : recipientName,
            lastMessage: content.substring(0, 50),
            lastMessageAt: FieldValue.serverTimestamp(),
            unreadByParent: (user.type === UserType.TEACHER || user.type === UserType.STUDENT) ? 1 : 0,
            unreadByTeacher: (user.type === UserType.PARENT || user.type === UserType.STUDENT) && recipientType === 'teacher' ? 1 : 0,
            unreadByStudent: user.type !== UserType.STUDENT ? 1 : 0,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          };

          convRef = await db.collection('academies').doc(academyId)
            .collection('conversations').add(convData);
          convId = convRef.id;
        }
      } else {
        convRef = db.collection('academies').doc(academyId)
          .collection('conversations').doc(convId);
      }

      // 메시지 저장
      const messageData = {
        conversationId: convId,
        senderId: user.id,
        senderType: user.type,
        senderName: user.name || (user.type === UserType.PARENT ? '학부모' : '선생님'),
        content: content.trim(),
        createdAt: FieldValue.serverTimestamp(),
        read: false,
      };

      await db.collection('academies').doc(academyId)
        .collection('messages').add(messageData);

      // 대화 업데이트
      const unreadField = user.type === UserType.PARENT ? 'unreadByTeacher' : 'unreadByParent';
      await convRef.update({
        lastMessage: content.substring(0, 50),
        lastMessageAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        [unreadField]: FieldValue.increment(1),
      });

      return res.status(201).json({ ok: true, conversationId: convId });
    }

    // PATCH: 읽음 처리
    if (req.method === 'PATCH') {
      const { conversationId, action } = req.body;

      if (action === 'markRead' && conversationId) {
        const convRef = db.collection('academies').doc(academyId)
          .collection('conversations').doc(conversationId);

        const unreadField = user.type === UserType.PARENT ? 'unreadByParent' : 'unreadByTeacher';
        await convRef.update({ [unreadField]: 0 });

        // 메시지들도 읽음 처리
        const messagesSnapshot = await db.collection('academies').doc(academyId)
          .collection('messages')
          .where('conversationId', '==', conversationId)
          .where('read', '==', false)
          .get();

        const batch = db.batch();
        messagesSnapshot.docs.forEach(doc => {
          if (doc.data().senderType !== user.type) {
            batch.update(doc.ref, { read: true });
          }
        });
        await batch.commit();

        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ ok: false, error: 'INVALID_ACTION' });
    }

    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  } catch (error) {
    logError('Messages API error', error);
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}
