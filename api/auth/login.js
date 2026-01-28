/**
 * 로그인 API
 * POST /api/auth/login
 */
import { db, auth, collections, isFirebaseInitialized, getInitError } from '../_core/firebase.js';
import {
  findUserByLoginId,
  verifyPassword,
  createCustomToken,
  updateLastLogin,
  generateSessionToken,
  saveSessionToken,
  UserType,
} from '../_core/auth.js';
import { getDoc, getAcademyByCode } from '../_core/firestore.js';
import { checkLoginRateLimit, checkRateLimitByIP } from '../_core/rateLimiter.js';
import { logError, logInfo, logSecurity } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  if (!isFirebaseInitialized()) {
    logError('Firebase not initialized', { error: getInitError() });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_CONFIG_ERROR',
      message: '서버 설정 오류입니다. 관리자에게 문의하세요.',
    });
  }

  try {
    const { loginId, password, academyCode } = req.body || {};

    if (!loginId || !password) {
      return res.status(400).json({
        ok: false,
        error: 'MISSING_FIELDS',
        message: '아이디와 비밀번호를 입력해주세요',
      });
    }

    // 입력 유효성 검사 (인젝션 방지)
    const loginIdStr = String(loginId).trim();
    const passwordStr = String(password);
    const academyCodeStr = academyCode ? String(academyCode).trim().toUpperCase() : null;

    // loginId 길이 검사 (전화번호 또는 이메일 또는 localId)
    if (loginIdStr.length < 3 || loginIdStr.length > 100) {
      return res.status(400).json({
        ok: false,
        error: 'INVALID_LOGIN_ID',
        message: '아이디 형식이 올바르지 않습니다',
      });
    }

    // 비밀번호 길이 검사
    if (passwordStr.length < 1 || passwordStr.length > 128) {
      return res.status(400).json({
        ok: false,
        error: 'INVALID_PASSWORD',
        message: '비밀번호 형식이 올바르지 않습니다',
      });
    }

    // academyCode 형식 검사 (알파벳 대문자 2-10자)
    if (academyCodeStr && !/^[A-Z]{2,10}$/.test(academyCodeStr)) {
      return res.status(400).json({
        ok: false,
        error: 'INVALID_ACADEMY_CODE',
        message: '학원 코드 형식이 올바르지 않습니다',
      });
    }

    // 로그인 Rate Limiting (무차별 대입 공격 방지)
    const loginRateLimit = checkLoginRateLimit(loginIdStr);
    if (!loginRateLimit.ok) {
      logSecurity('Login rate limit exceeded', { loginId: loginIdStr });
      return res.status(429).json({
        ok: false,
        error: loginRateLimit.error,
        message: loginRateLimit.message,
      });
    }

    // IP 기반 Rate Limiting
    const ipRateLimit = checkRateLimitByIP(req, 'login');
    if (!ipRateLimit.ok) {
      logSecurity('IP rate limit exceeded', { loginId: loginIdStr, ip: req.headers['x-forwarded-for'] || req.socket?.remoteAddress });
      return res.status(429).json({
        ok: false,
        error: ipRateLimit.error,
        message: ipRateLimit.message,
      });
    }

    const user = await findUserByLoginId(loginIdStr, academyCodeStr);

    if (!user) {
      logSecurity('Login failed - user not found', { loginId: loginIdStr });
      return res.status(401).json({
        ok: false,
        error: 'USER_NOT_FOUND',
        message: '아이디 또는 비밀번호가 일치하지 않습니다',
      });
    }

    const isValid = verifyPassword(passwordStr, user.passwordHash, user.passwordSalt);

    if (!isValid) {
      logSecurity('Login failed - invalid password', { loginId: loginIdStr, userId: user.id });
      return res.status(401).json({
        ok: false,
        error: 'INVALID_PASSWORD',
        message: '아이디 또는 비밀번호가 일치하지 않습니다',
      });
    }

    if (user.status !== 'active') {
      return res.status(403).json({
        ok: false,
        error: 'USER_INACTIVE',
        message: '비활성화된 계정입니다',
      });
    }

    await updateLastLogin(user.id);

    logInfo('Login successful', { userId: user.id, userType: user.type });

    const customToken = await createCustomToken(user.id, {
      type: user.type,
    });

    // 세션 토큰 생성 및 저장 (API 직접 호출용)
    // 세션 메타데이터 포함 (감사 로그 및 세션 고정 공격 방지)
    const sessionToken = generateSessionToken();
    await saveSessionToken(user.id, sessionToken, {
      ip: req.headers['x-forwarded-for'] || req.socket?.remoteAddress,
      userAgent: req.headers['user-agent'],
    });

    const responseData = {
      ok: true,
      customToken,
      // 세션 토큰은 개발 모드에서만 반환 (보안)
      ...(process.env.NODE_ENV === 'development' && { sessionToken }),
      user: {
        id: user.id,
        type: user.type,
      },
    };

    switch (user.type) {
      case UserType.SUPERADMIN:
        responseData.user.email = user.email;
        break;

      case UserType.ACADEMY_ADMIN:
        responseData.user.email = user.email;
        responseData.user.academyId = user.academyId;
        const adminAcademy = await getDoc(collections.academy(user.academyId));
        if (adminAcademy) {
          responseData.academy = {
            id: adminAcademy.id,
            code: adminAcademy.code,
            name: adminAcademy.name,
            branding: adminAcademy.branding,
          };
        }
        break;

      case UserType.TEACHER:
        responseData.user.email = user.email;

        // 다중 학원 강사 체크
        if (user.academyIds && user.academyIds.length > 1) {
          // 여러 학원에 소속된 강사 - 병렬 조회
          responseData.user.isMultiAcademy = true;

          const staffRefs = user.staffRefs || [];
          const academyDocs = await Promise.all(
            staffRefs.map(sr => getDoc(collections.academy(sr.academyId)))
          );

          responseData.academies = academyDocs
            .map((doc, idx) => doc ? {
              id: doc.id,
              code: doc.code,
              name: doc.name,
              branding: doc.branding,
              staffId: staffRefs[idx].staffId,
            } : null)
            .filter(Boolean);

          // 첫 번째 학원을 기본으로 설정
          if (responseData.academies.length > 0) {
            responseData.user.academyId = responseData.academies[0].id;
            responseData.user.teacherId = responseData.academies[0].staffId;
            responseData.academy = responseData.academies[0];

            const teacherDoc = await getDoc(collections.staff(responseData.academies[0].id).doc(responseData.academies[0].staffId));
            if (teacherDoc) {
              responseData.user.name = teacherDoc.name;
            }
          }
        } else {
          // 단일 학원 강사 - 병렬 조회
          responseData.user.teacherId = user.teacherId;
          responseData.user.academyId = user.academyId;

          const [teacherDoc, teacherAcademy] = await Promise.all([
            user.academyId && user.teacherId
              ? getDoc(collections.staff(user.academyId).doc(user.teacherId))
              : null,
            user.academyId
              ? getDoc(collections.academy(user.academyId))
              : null,
          ]);

          if (teacherDoc) {
            responseData.user.name = teacherDoc.name;
          }
          if (teacherAcademy) {
            responseData.academy = {
              id: teacherAcademy.id,
              code: teacherAcademy.code,
              name: teacherAcademy.name,
              branding: teacherAcademy.branding,
            };
          }
        }
        break;

      case UserType.PARENT:
        responseData.user.parentId = user.parentId;
        const parentDoc = await getDoc(collections.parents().doc(user.parentId));
        if (parentDoc) {
          responseData.user.name = parentDoc.name;
          responseData.user.phone = parentDoc.phone1;

          // 학부모가 등록된 학원 목록 조회 - 병렬 처리
          if (parentDoc.academies && parentDoc.academies.length > 0) {
            const academyInfos = parentDoc.academies;

            // 1단계: 모든 학원 정보 병렬 조회
            const academyDocs = await Promise.all(
              academyInfos.map(info => getDoc(collections.academy(info.academyId)))
            );

            // 2단계: 유효한 학원들에 대해 자녀 수 병렬 조회
            const validAcademies = academyDocs
              .map((doc, idx) => doc ? { doc, info: academyInfos[idx] } : null)
              .filter(Boolean);

            const childrenCounts = await Promise.all(
              validAcademies.map(({ doc }) =>
                collections.enrollments(doc.id)
                  .where('parentPhone', '==', parentDoc.phone1)
                  .where('status', '==', 'active')
                  .get()
                  .then(snap => snap.size)
              )
            );

            responseData.academies = validAcademies.map(({ doc }, idx) => ({
              id: doc.id,
              code: doc.code,
              name: doc.name,
              branding: doc.branding,
              childrenCount: childrenCounts[idx],
            }));

            // 다중 학원 여부 표시
            if (responseData.academies.length > 1) {
              responseData.user.isMultiAcademy = true;
            }

            // 첫 번째 학원을 기본으로 설정
            if (responseData.academies.length > 0) {
              responseData.academy = responseData.academies[0];
            }
          }
        }

        // 특정 학원 코드로 로그인한 경우 해당 학원 선택
        if (academyCodeStr) {
          const academy = await getAcademyByCode(academyCodeStr);
          if (academy) {
            responseData.academy = {
              id: academy.id,
              code: academy.code,
              name: academy.name,
              branding: academy.branding,
            };
          }
        }
        break;

      case UserType.STUDENT:
        responseData.user.studentId = user.studentId;
        responseData.user.parentId = user.parentId;
        responseData.user.academyId = user.academyId;

        // 학생 정보와 학원 정보 병렬 조회
        const [enrollmentDoc, studentAcademy] = await Promise.all([
          user.academyId && user.studentId
            ? getDoc(collections.enrollments(user.academyId).doc(user.studentId))
            : null,
          user.academyId
            ? getDoc(collections.academy(user.academyId))
            : null,
        ]);

        if (enrollmentDoc) {
          responseData.user.name = enrollmentDoc.studentName;
          responseData.user.localId = enrollmentDoc.localId;
        }
        if (studentAcademy) {
          responseData.academy = {
            id: studentAcademy.id,
            code: studentAcademy.code,
            name: studentAcademy.name,
            branding: studentAcademy.branding,
          };
        }
        break;
    }

    return res.status(200).json(responseData);
  } catch (error) {
    const safeLoginId = req.body?.loginId ? String(req.body.loginId).substring(0, 50) : 'unknown';
    logError('Login error', error, { loginId: safeLoginId });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}
