/**
 * API 응답 헬퍼
 * 일관된 응답 형식 제공
 */

/**
 * 성공 응답
 * @param {Response} res - Express response 객체
 * @param {Object} data - 응답 데이터
 * @param {number} status - HTTP 상태 코드 (기본: 200)
 */
export function success(res, data = {}, status = 200) {
  return res.status(status).json({
    ok: true,
    ...data,
  });
}

/**
 * 생성 성공 응답
 * @param {Response} res - Express response 객체
 * @param {Object} data - 응답 데이터
 */
export function created(res, data = {}) {
  return success(res, data, 201);
}

/**
 * 에러 응답 (일관된 형식)
 * @param {Response} res - Express response 객체
 * @param {number} status - HTTP 상태 코드
 * @param {string} error - 에러 코드
 * @param {string} message - 사용자 친화적 메시지
 * @param {Object} extra - 추가 데이터
 */
export function error(res, status, errorCode, message, extra = {}) {
  return res.status(status).json({
    ok: false,
    error: errorCode,
    message,
    ...extra,
  });
}

// 자주 사용하는 에러 응답 단축 함수들

/**
 * 400 Bad Request
 */
export function badRequest(res, errorCode, message, extra = {}) {
  return error(res, 400, errorCode, message, extra);
}

/**
 * 401 Unauthorized
 */
export function unauthorized(res, message = '인증이 필요합니다') {
  return error(res, 401, 'UNAUTHORIZED', message);
}

/**
 * 403 Forbidden
 */
export function forbidden(res, message = '접근 권한이 없습니다') {
  return error(res, 403, 'FORBIDDEN', message);
}

/**
 * 404 Not Found
 */
export function notFound(res, resource = '리소스', message = null) {
  return error(res, 404, 'NOT_FOUND', message || `${resource}를 찾을 수 없습니다`);
}

/**
 * 405 Method Not Allowed
 */
export function methodNotAllowed(res) {
  return error(res, 405, 'METHOD_NOT_ALLOWED', '허용되지 않은 메소드입니다');
}

/**
 * 409 Conflict
 */
export function conflict(res, errorCode, message) {
  return error(res, 409, errorCode, message);
}

/**
 * 429 Too Many Requests
 */
export function tooManyRequests(res, message = '요청이 너무 많습니다', retryAfter = null) {
  const extra = retryAfter ? { retryAfter } : {};
  return error(res, 429, 'TOO_MANY_REQUESTS', message, extra);
}

/**
 * 500 Internal Server Error
 */
export function serverError(res, message = '서버 오류가 발생했습니다') {
  return error(res, 500, 'SERVER_ERROR', message);
}

/**
 * 503 Service Unavailable
 */
export function serviceUnavailable(res, message = '서비스를 일시적으로 사용할 수 없습니다') {
  return error(res, 503, 'SERVICE_UNAVAILABLE', message);
}

// 필수 필드 검증 헬퍼
export function validateRequired(body, fields) {
  const missing = [];
  for (const field of fields) {
    const value = body?.[field];
    if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
      missing.push(field);
    }
  }
  return missing;
}

/**
 * 필수 필드 검증 및 에러 응답
 * @returns {boolean} true면 에러 발생, false면 통과
 */
export function checkRequired(res, body, fields) {
  const missing = validateRequired(body, fields);
  if (missing.length > 0) {
    badRequest(res, 'MISSING_FIELDS', `필수 항목이 누락되었습니다: ${missing.join(', ')}`);
    return true; // 에러 발생
  }
  return false; // 통과
}

/**
 * CORS 헤더 설정 헬퍼
 */
export function setCorsHeaders(res, methods = 'GET, POST, PUT, PATCH, DELETE, OPTIONS') {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');
}

/**
 * OPTIONS 요청 처리
 */
export function handleOptions(req, res) {
  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return true;
  }
  return false;
}

export default {
  success,
  created,
  error,
  badRequest,
  unauthorized,
  forbidden,
  notFound,
  methodNotAllowed,
  conflict,
  tooManyRequests,
  serverError,
  serviceUnavailable,
  validateRequired,
  checkRequired,
  setCorsHeaders,
  handleOptions,
};
