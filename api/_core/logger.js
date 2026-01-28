/**
 * 중앙화된 로깅 유틸리티
 *
 * 프로덕션에서는 외부 서비스 (Sentry, Datadog 등) 연동 준비
 * 현재는 구조화된 JSON 로그 출력
 */

const LOG_LEVELS = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

const currentLevel = LOG_LEVELS[process.env.LOG_LEVEL] ?? LOG_LEVELS.info;
const isProduction = process.env.NODE_ENV === 'production';

/**
 * 구조화된 로그 출력
 */
function log(level, message, meta = {}) {
  if (LOG_LEVELS[level] > currentLevel) return;

  const logEntry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...meta,
  };

  // 프로덕션: JSON 형식 (로그 수집기 친화적)
  // 개발: 읽기 쉬운 형식
  if (isProduction) {
    console[level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log'](
      JSON.stringify(logEntry)
    );
  } else {
    const prefix = `[${logEntry.timestamp}] [${level.toUpperCase()}]`;
    const metaStr = Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
    console[level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log'](
      `${prefix} ${message}${metaStr}`
    );
  }

  return logEntry;
}

/**
 * 에러 로그 (외부 서비스 연동 준비)
 */
export function logError(message, error = null, meta = {}) {
  const errorMeta = {
    ...meta,
    ...(error && {
      errorName: error.name,
      errorMessage: error.message,
      errorStack: isProduction ? undefined : error.stack,
    }),
  };

  const logEntry = log('error', message, errorMeta);

  // TODO: 외부 에러 추적 서비스 연동
  // if (isProduction && sentryEnabled) {
  //   Sentry.captureException(error, { extra: meta });
  // }

  return logEntry;
}

/**
 * 경고 로그
 */
export function logWarn(message, meta = {}) {
  return log('warn', message, meta);
}

/**
 * 정보 로그
 */
export function logInfo(message, meta = {}) {
  return log('info', message, meta);
}

/**
 * 디버그 로그 (개발 환경에서만)
 */
export function logDebug(message, meta = {}) {
  return log('debug', message, meta);
}

/**
 * API 요청 로그
 */
export function logRequest(req, res, duration) {
  const meta = {
    method: req.method,
    path: req.path || req.url,
    statusCode: res.statusCode,
    duration: `${duration}ms`,
    userAgent: req.headers['user-agent'],
    ip: req.headers['x-forwarded-for']?.split(',')[0] || req.connection?.remoteAddress,
  };

  if (res.statusCode >= 500) {
    log('error', 'Request failed', meta);
  } else if (res.statusCode >= 400) {
    log('warn', 'Request error', meta);
  } else {
    log('info', 'Request completed', meta);
  }
}

/**
 * 보안 이벤트 로그
 */
export function logSecurity(event, meta = {}) {
  return log('warn', `[SECURITY] ${event}`, {
    ...meta,
    category: 'security',
  });
}

/**
 * 감사 로그 (Firestore 영구 저장)
 * 보안에 민감한 작업의 이력을 영구 보관
 *
 * @param {string} action - 작업 유형 (e.g., 'staff_create', 'payment_record', 'academy_update')
 * @param {object} params - 로그 파라미터
 * @param {string} params.userId - 작업 수행자 ID
 * @param {string} params.userType - 작업 수행자 유형 (superadmin, academy_admin, etc.)
 * @param {string} params.academyId - 대상 학원 ID (선택)
 * @param {string} params.targetId - 대상 리소스 ID (선택)
 * @param {string} params.targetType - 대상 리소스 유형 (선택)
 * @param {object} params.details - 추가 상세 정보 (선택)
 * @param {string} params.ip - 요청 IP (선택)
 */
export async function logAudit(action, params = {}) {
  const {
    userId,
    userType,
    academyId,
    targetId,
    targetType,
    details = {},
    ip,
  } = params;

  const auditEntry = {
    action,
    userId: userId || null,
    userType: userType || null,
    academyId: academyId || null,
    targetId: targetId || null,
    targetType: targetType || null,
    details: details || {},
    ip: ip || null,
    timestamp: new Date().toISOString(),
    createdAt: new Date(),
  };

  // 콘솔 로그 (구조화된 출력)
  log('info', `[AUDIT] ${action}`, auditEntry);

  // Firestore 영구 저장 (비동기, 실패해도 API 응답에 영향 없음)
  try {
    // Dynamic import to avoid circular dependency
    const { db } = await import('./firebase.js');
    if (db) {
      const auditRef = db.collection('audit_logs').doc();
      await auditRef.set(auditEntry);
    }
  } catch (error) {
    // 감사 로그 저장 실패는 콘솔에만 기록 (API 동작에 영향 없음)
    log('error', 'Failed to save audit log', {
      action,
      error: error.message,
    });
  }

  return auditEntry;
}

export default {
  error: logError,
  warn: logWarn,
  info: logInfo,
  debug: logDebug,
  request: logRequest,
  security: logSecurity,
  audit: logAudit,
};
