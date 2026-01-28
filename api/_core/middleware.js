/**
 * 인증 미들웨어
 * Flow Mate - 영어학원 SaaS 플랫폼
 */
import { collections } from './firebase.js';
import { verifyIdToken, verifyPassword, UserType, verifyToken } from './auth.js';
import { getDoc, getAcademyByCode } from './firestore.js';
import { logError } from './logger.js';

// 환경 변수
const NODE_ENV = process.env.NODE_ENV || 'development';
const CORS_ORIGINS = process.env.CORS_ORIGINS || '*';

// CORS 허용 origin 파싱
const allowedOrigins = CORS_ORIGINS === '*'
  ? null  // null = 모든 origin 허용
  : CORS_ORIGINS.split(',').map(s => s.trim()).filter(Boolean);

/**
 * CORS 헤더 설정 (Vercel 서버리스 함수용)
 * @param {object} req - Express request 객체 (origin 검증용)
 * @param {object} res - Express response 객체
 * @param {string[]} methods - 허용할 HTTP 메서드 (기본: GET, POST, PATCH, DELETE, OPTIONS)
 */
export function setCorsHeaders(res, methods = ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'], req = null) {
  let allowedOrigin = '*';

  // 프로덕션: origin 검증
  if (NODE_ENV === 'production' && allowedOrigins && req) {
    const requestOrigin = req.headers.origin;
    if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
      allowedOrigin = requestOrigin;
    } else if (requestOrigin) {
      // 허용되지 않은 origin은 첫 번째 허용 origin으로 설정 (CORS 차단)
      allowedOrigin = allowedOrigins[0] || '';
    }
  }

  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', methods.join(', '));
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Content-Type', 'application/json');
}

/**
 * CORS 래퍼 - 핸들러를 CORS/OPTIONS 처리로 감싸기
 * @param {Function} handler - API 핸들러 함수 (req, res) => Promise
 * @param {object} options - 옵션
 * @param {string[]} options.methods - 허용할 HTTP 메서드
 * @returns {Function} 래핑된 핸들러
 *
 * @example
 * export default withCors(async (req, res) => {
 *   // 핸들러 로직 (CORS/OPTIONS 이미 처리됨)
 * }, { methods: ['GET', 'POST'] });
 */
export function withCors(handler, options = {}) {
  const methods = options.methods || ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'];

  return async function corsWrappedHandler(req, res) {
    setCorsHeaders(res, methods, req);

    // OPTIONS 요청 처리 (preflight)
    if (req.method === 'OPTIONS') {
      return res.status(200).end();
    }

    // 허용되지 않은 메서드 차단
    if (!methods.includes(req.method)) {
      return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
    }

    // 실제 핸들러 실행
    return handler(req, res);
  };
}

/**
 * API 핸들러 생성기 - CORS, 인증, 에러 처리 통합
 * @param {object} config - 핸들러 설정
 * @param {string[]} config.methods - 허용할 HTTP 메서드
 * @param {string} config.auth - 인증 요구 수준 ('none', 'required', 'optional')
 * @param {string[]} config.allowedTypes - 허용할 사용자 유형 (auth='required' 시)
 * @param {Function} config.handler - 핸들러 함수 (req, res, context) => Promise
 * @returns {Function} 완성된 API 핸들러
 *
 * @example
 * export default createApiHandler({
 *   methods: ['GET', 'POST'],
 *   auth: 'required',
 *   allowedTypes: ['academy_admin', 'teacher'],
 *   handler: async (req, res, { user }) => {
 *     // user 정보 사용 가능
 *     return res.status(200).json({ ok: true });
 *   }
 * });
 */
export function createApiHandler(config) {
  const {
    methods = ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    auth = 'required',
    allowedTypes = null,
    handler
  } = config;

  return withCors(async (req, res) => {
    let context = {};

    try {
      // 인증 처리
      if (auth === 'required' || auth === 'optional') {
        const authResult = await verifyToken(req);

        if (auth === 'required' && !authResult.ok) {
          return res.status(401).json({
            ok: false,
            error: authResult.error,
            message: '인증이 필요합니다'
          });
        }

        if (authResult.ok) {
          context.user = authResult.user;

          // 허용된 사용자 유형 확인
          if (allowedTypes && !allowedTypes.includes(authResult.user.type)) {
            return res.status(403).json({
              ok: false,
              error: 'FORBIDDEN',
              message: '접근 권한이 없습니다'
            });
          }
        }
      }

      // 핸들러 실행
      return await handler(req, res, context);

    } catch (error) {
      logError('API Handler Error', error, {
        method: req.method,
        path: req.url,
        userId: context?.user?.id
      });

      return res.status(500).json({
        ok: false,
        error: 'SERVER_ERROR',
        message: '서버 오류가 발생했습니다'
      });
    }
  }, { methods });
}

/**
 * Bearer 토큰 추출
 */
function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  return authHeader.split('Bearer ')[1];
}

/**
 * 세션 쿠키 추출
 */
function extractSessionFromCookie(req) {
  const cookies = req.headers.cookie || '';
  const sessionCookie = cookies
    .split(';')
    .find((c) => c.trim().startsWith('session='));
  if (!sessionCookie) return null;
  return sessionCookie.split('=')[1];
}

/**
 * 기본 토큰 검증
 */
export async function verifyAuth(req) {
  const token = extractToken(req);
  if (!token) {
    return { ok: false, status: 401, error: 'NO_TOKEN' };
  }

  const result = await verifyIdToken(token);
  if (!result.ok) {
    return { ok: false, status: 401, error: result.error };
  }

  // 사용자 정보 조회
  const userDoc = await collections.users().doc(result.user.uid).get();
  if (!userDoc.exists) {
    return { ok: false, status: 401, error: 'USER_NOT_FOUND' };
  }

  const userData = userDoc.data();
  if (userData.status !== 'active') {
    return { ok: false, status: 403, error: 'USER_INACTIVE' };
  }

  return {
    ok: true,
    user: {
      id: userDoc.id,
      ...userData,
      firebaseUser: result.user,
    },
  };
}

/**
 * 슈퍼관리자 권한 검증
 */
export async function requireSuperAdmin(req) {
  const authResult = await verifyAuth(req);
  if (!authResult.ok) return authResult;

  if (authResult.user.type !== UserType.SUPERADMIN) {
    return { ok: false, status: 403, error: 'NOT_SUPERADMIN' };
  }

  return authResult;
}

/**
 * 학원 스태프 권한 검증
 */
export async function requireAcademyStaff(req, academyId) {
  const authResult = await verifyAuth(req);
  if (!authResult.ok) return authResult;

  const { user } = authResult;

  // 슈퍼관리자는 모든 학원 접근 가능
  if (user.type === UserType.SUPERADMIN) {
    const academy = await getDoc(collections.academy(academyId));
    if (!academy) {
      return { ok: false, status: 404, error: 'ACADEMY_NOT_FOUND' };
    }
    return { ...authResult, academy, role: 'superadmin' };
  }

  // 학원 관리자
  if (user.type === UserType.ACADEMY_ADMIN) {
    if (user.academyId !== academyId) {
      return { ok: false, status: 403, error: 'NOT_YOUR_ACADEMY' };
    }
    const academy = await getDoc(collections.academy(academyId));
    return { ...authResult, academy, role: 'academy_admin' };
  }

  // 강사
  if (user.type === UserType.TEACHER) {
    const staffDoc = await collections.staff(academyId).doc(user.teacherId).get();
    if (!staffDoc.exists || staffDoc.data().status !== 'active') {
      return { ok: false, status: 403, error: 'NOT_STAFF' };
    }
    const academy = await getDoc(collections.academy(academyId));
    return {
      ...authResult,
      academy,
      staff: { id: staffDoc.id, ...staffDoc.data() },
      role: 'teacher',
    };
  }

  return { ok: false, status: 403, error: 'NOT_AUTHORIZED' };
}

/**
 * 학원 관리자 권한 검증
 */
export async function requireAcademyAdmin(req, academyId) {
  const result = await requireAcademyStaff(req, academyId);
  if (!result.ok) return result;

  if (result.role !== 'superadmin' && result.role !== 'academy_admin') {
    return { ok: false, status: 403, error: 'NOT_ACADEMY_ADMIN' };
  }

  return result;
}

/**
 * 학부모/학생 권한 검증
 */
export async function requireParentOrStudent(req, academyId) {
  const authResult = await verifyAuth(req);
  if (!authResult.ok) return authResult;

  const { user } = authResult;

  // 학부모
  if (user.type === UserType.PARENT) {
    // 해당 학원에 등록된 학생이 있는지 확인
    const enrollments = await collections
      .enrollments(academyId)
      .where('parentId', '==', user.parentId)
      .limit(1)
      .get();

    if (enrollments.empty) {
      return { ok: false, status: 403, error: 'NO_ENROLLMENT' };
    }

    return { ...authResult, role: 'parent' };
  }

  // 학생
  if (user.type === UserType.STUDENT) {
    const enrollment = await collections
      .enrollments(academyId)
      .where('studentId', '==', user.studentId)
      .limit(1)
      .get();

    if (enrollment.empty) {
      return { ok: false, status: 403, error: 'NO_ENROLLMENT' };
    }

    return { ...authResult, role: 'student' };
  }

  return { ok: false, status: 403, error: 'NOT_AUTHORIZED' };
}

/**
 * 학원 코드로 학원 정보 조회 (공개 - 인증 불필요)
 */
export async function getAcademyPublicInfo(academyCode) {
  const academy = await getAcademyByCode(academyCode);
  if (!academy) {
    return null;
  }

  // 공개 정보만 반환
  return {
    id: academy.id,
    code: academy.code,
    name: academy.name,
    branding: academy.branding || {},
  };
}

/**
 * API 응답 헬퍼
 */
export function sendResponse(res, status, data) {
  res.status(status).json(data);
}

export function sendError(res, status, error, message = null) {
  res.status(status).json({
    ok: false,
    error,
    message: message || getErrorMessage(error),
  });
}

export function sendSuccess(res, data = {}) {
  res.status(200).json({ ok: true, ...data });
}

/**
 * 역할 기반 권한 검증 헬퍼
 * @param {object} user - 인증된 사용자 객체
 * @param {string[]} allowedRoles - 허용된 역할 목록
 * @returns {{ ok: boolean, status?: number, error?: string }}
 *
 * @example
 * const roleCheck = requireRole(user, ['superadmin', 'academy_admin']);
 * if (!roleCheck.ok) {
 *   return res.status(roleCheck.status).json({ ok: false, error: roleCheck.error });
 * }
 */
export function requireRole(user, allowedRoles) {
  if (!user) {
    return { ok: false, status: 401, error: 'UNAUTHORIZED' };
  }

  if (!allowedRoles.includes(user.type)) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      message: `이 작업은 ${allowedRoles.join(', ')} 권한이 필요합니다`,
    };
  }

  return { ok: true };
}

/**
 * 학원 접근 권한 검증 헬퍼
 * @param {object} user - 인증된 사용자 객체
 * @param {string} academyId - 접근하려는 학원 ID
 * @returns {{ ok: boolean, status?: number, error?: string }}
 *
 * @example
 * const accessCheck = requireAcademyAccess(user, academyId);
 * if (!accessCheck.ok) {
 *   return res.status(accessCheck.status).json({ ok: false, error: accessCheck.error });
 * }
 */
export function requireAcademyAccess(user, academyId) {
  if (!user) {
    return { ok: false, status: 401, error: 'UNAUTHORIZED' };
  }

  // 슈퍼관리자는 모든 학원 접근 가능
  if (user.type === UserType.SUPERADMIN) {
    return { ok: true, role: 'superadmin' };
  }

  // 학원 관련 역할은 본인 학원만 접근 가능
  if (['academy_admin', 'teacher'].includes(user.type)) {
    if (user.academyId !== academyId) {
      return {
        ok: false,
        status: 403,
        error: 'NOT_YOUR_ACADEMY',
        message: '해당 학원에 대한 접근 권한이 없습니다',
      };
    }
    return { ok: true, role: user.type };
  }

  return {
    ok: false,
    status: 403,
    error: 'NOT_AUTHORIZED',
    message: '접근 권한이 없습니다',
  };
}

/**
 * 에러 메시지 매핑
 */
function getErrorMessage(error) {
  const messages = {
    NO_TOKEN: '인증 토큰이 필요합니다',
    INVALID_TOKEN: '유효하지 않은 토큰입니다',
    USER_NOT_FOUND: '사용자를 찾을 수 없습니다',
    USER_INACTIVE: '비활성화된 계정입니다',
    NOT_SUPERADMIN: '슈퍼관리자 권한이 필요합니다',
    NOT_ACADEMY_ADMIN: '학원 관리자 권한이 필요합니다',
    NOT_STAFF: '스태프 권한이 필요합니다',
    NOT_YOUR_ACADEMY: '해당 학원에 대한 권한이 없습니다',
    NOT_AUTHORIZED: '접근 권한이 없습니다',
    ACADEMY_NOT_FOUND: '학원을 찾을 수 없습니다',
    NO_ENROLLMENT: '등록된 학생이 없습니다',
    INVALID_PASSWORD: '비밀번호가 일치하지 않습니다',
    PHONE_NOT_VERIFIED: '전화번호 인증이 필요합니다',
  };

  return messages[error] || '알 수 없는 오류가 발생했습니다';
}
