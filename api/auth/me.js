/**
 * 현재 사용자 정보 조회 API
 * GET /api/auth/me
 */
import { db, collections, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken } from '../_core/auth.js';
import { getDoc } from '../_core/firestore.js';
import { logError } from '../_core/logger.js';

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
    return res.status(500).json({ ok: false, error: 'SERVER_CONFIG_ERROR' });
  }

  // 인증 확인
  const auth = await verifyToken(req);
  if (!auth.ok) {
    return res.status(401).json({ ok: false, error: auth.error || 'UNAUTHORIZED' });
  }

  const user = auth.user;

  try {
    const responseData = {
      ok: true,
      user: {
        id: user.id,
        type: user.type,
        status: user.status
      }
    };

    // 타입별 추가 정보
    switch (user.type) {
      case 'superadmin':
        responseData.user.email = user.email;
        break;

      case 'academy_admin':
        responseData.user.email = user.email;
        responseData.user.academyId = user.academyId;
        if (user.academyId) {
          const academyDoc = await collections.academies().doc(user.academyId).get();
          if (academyDoc.exists) {
            const academy = academyDoc.data();
            responseData.academy = {
              id: academyDoc.id,
              code: academy.code,
              name: academy.name,
              branding: academy.branding
            };
          }
        }
        break;

      case 'teacher':
        responseData.user.email = user.email;
        responseData.user.teacherId = user.teacherId;
        responseData.user.academyId = user.academyId;
        if (user.academyId) {
          const academyDoc = await collections.academies().doc(user.academyId).get();
          if (academyDoc.exists) {
            const academy = academyDoc.data();
            responseData.academy = {
              id: academyDoc.id,
              code: academy.code,
              name: academy.name
            };
          }
        }
        break;

      case 'parent':
        responseData.user.parentId = user.parentId;
        if (user.parentId) {
          const parentDoc = await collections.parents().doc(user.parentId).get();
          if (parentDoc.exists) {
            const parent = parentDoc.data();
            responseData.user.name = parent.name;
            responseData.user.phone = parent.phone1;
            responseData.user.tempPassword = parent.tempPassword || false;

            // 학부모가 등록된 모든 학원 정보 반환
            if (parent.academies && parent.academies.length > 0) {
              responseData.academies = parent.academies.map(a => ({
                academyId: a.academyId,
                academyName: a.academyName
              }));
            } else {
              // academies 배열이 없으면 enrollments에서 찾기
              // 주의: 전체 학원 조회 대신 컬렉션 그룹 쿼리 사용 (N+1 방지)
              // Firestore는 서브컬렉션에 대한 직접 쿼리를 지원하지 않으므로
              // 학원 목록을 먼저 조회하되 병렬로 enrollment 확인
              const academiesSnap = await collections.academies().limit(50).get();

              if (academiesSnap.empty) {
                responseData.academies = [];
              } else {
                // 병렬로 모든 학원의 enrollment 확인 (N+1 → 1+N 병렬)
                const enrollmentChecks = await Promise.all(
                  academiesSnap.docs.map(academyDoc =>
                    collections.enrollments(academyDoc.id)
                      .where('parentPhone', '==', parent.phone1)
                      .where('status', '==', 'active')
                      .limit(1)
                      .get()
                      .then(snap => ({
                        academyId: academyDoc.id,
                        academyName: academyDoc.data().name,
                        hasEnrollment: !snap.empty
                      }))
                  )
                );

                responseData.academies = enrollmentChecks
                  .filter(a => a.hasEnrollment)
                  .map(a => ({
                    academyId: a.academyId,
                    academyName: a.academyName
                  }));
              }
            }
          }
        }
        break;

      case 'student':
        responseData.user.studentId = user.studentId;
        responseData.user.parentId = user.parentId;
        break;
    }

    return res.status(200).json(responseData);

  } catch (error) {
    logError('Me API error', error);
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}
