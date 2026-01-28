/**
 * 학부모 - 자녀 학생 목록 API
 * /api/parent/students
 *
 * GET: 로그인한 학부모의 자녀 목록 조회
 */
import { db, collections, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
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

  // 학부모 또는 학생 권한 확인
  const allowedTypes = [UserType.PARENT, UserType.STUDENT];
  if (!allowedTypes.includes(authResult.user.type)) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '학부모 또는 학생 권한이 필요합니다',
    });
  }

  try {
    const user = authResult.user;

    // 학생인 경우 자신의 정보만 반환
    if (user.type === UserType.STUDENT) {
      const studentId = user.studentId;
      const academyId = user.academyId;

      if (!studentId || !academyId) {
        return res.status(400).json({
          ok: false,
          error: 'MISSING_INFO',
          message: '학생 정보가 없습니다',
        });
      }

      const enrollDoc = await collections.enrollments(academyId).doc(studentId).get();
      if (!enrollDoc.exists) {
        return res.status(404).json({
          ok: false,
          error: 'NOT_FOUND',
          message: '학생 정보를 찾을 수 없습니다',
        });
      }

      const enrollData = enrollDoc.data();
      const academyDoc = await collections.academy(academyId).get();
      const academyData = academyDoc.exists ? academyDoc.data() : {};

      // 반 정보 조회
      let className = null;
      if (enrollData.classIds && enrollData.classIds.length > 0) {
        const classDoc = await collections.classes(academyId).doc(enrollData.classIds[0]).get();
        if (classDoc.exists) {
          className = classDoc.data().name;
        }
      }

      return res.status(200).json({
        ok: true,
        students: [{
          id: enrollDoc.id,
          enrollmentId: enrollDoc.id,
          name: enrollData.studentName,
          academyId,
          academyName: academyData.name || '',
          className,
          classIds: enrollData.classIds || [],
          localId: enrollData.localId,
          grade: enrollData.grade,
          school: enrollData.school,
        }],
      });
    }

    // 학부모인 경우 - parentId로 학부모 문서 조회하여 전화번호 확인
    const parentId = user.parentId;

    if (!parentId) {
      return res.status(400).json({
        ok: false,
        error: 'NO_PARENT_ID',
        message: '학부모 정보가 없습니다',
      });
    }

    // parents 컬렉션에서 학부모 문서 조회
    const parentDoc = await collections.parents().doc(parentId).get();
    if (!parentDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'PARENT_NOT_FOUND',
        message: '학부모 정보를 찾을 수 없습니다',
      });
    }

    const parentData = parentDoc.data();
    const parentPhone = parentData.phone1;

    if (!parentPhone) {
      return res.status(400).json({
        ok: false,
        error: 'NO_PHONE',
        message: '전화번호 정보가 없습니다',
      });
    }

    // 전체 학원에서 해당 학부모 전화번호로 등록된 학생 찾기
    const academiesSnapshot = await collections.academies().get();
    const students = [];

    for (const academyDoc of academiesSnapshot.docs) {
      const academyId = academyDoc.id;
      const academyData = academyDoc.data();

      // 해당 학원의 enrollments에서 parentPhone으로 검색
      const enrollmentsSnapshot = await collections.enrollments(academyId)
        .where('parentPhone', '==', parentPhone)
        .where('status', '==', 'active')
        .get();

      for (const enrollDoc of enrollmentsSnapshot.docs) {
        const enrollData = enrollDoc.data();

        // 반 정보 조회
        let className = null;
        if (enrollData.classIds && enrollData.classIds.length > 0) {
          const classDoc = await collections.classes(academyId).doc(enrollData.classIds[0]).get();
          if (classDoc.exists) {
            className = classDoc.data().name;
          }
        }

        students.push({
          id: enrollDoc.id,  // enrollment ID를 학생 ID로 사용
          enrollmentId: enrollDoc.id,
          name: enrollData.studentName,
          academyId,
          academyName: academyData.name,
          className,
          classIds: enrollData.classIds || [],
          localId: enrollData.localId,
          grade: enrollData.grade,
          school: enrollData.school,
        });
      }
    }

    return res.status(200).json({
      ok: true,
      students,
    });
  } catch (error) {
    logError('Parent students error', error, { parentId: authResult.user?.parentId });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}
