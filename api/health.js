/**
 * 헬스체크 API
 * GET /api/health
 *
 * 서비스 상태 및 의존성 확인
 */
import { isFirebaseInitialized, getInitError } from './_core/firebase.js';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  }

  const health = {
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version || '1.0.0',
    environment: process.env.NODE_ENV || 'development',
    uptime: process.uptime(),
    checks: {},
  };

  // Firebase 연결 상태
  health.checks.firebase = {
    status: isFirebaseInitialized() ? 'ok' : 'error',
    message: isFirebaseInitialized() ? 'Connected' : getInitError()?.message || 'Not initialized',
  };

  // 메모리 사용량
  const memUsage = process.memoryUsage();
  health.checks.memory = {
    status: 'ok',
    heapUsed: Math.round(memUsage.heapUsed / 1024 / 1024) + 'MB',
    heapTotal: Math.round(memUsage.heapTotal / 1024 / 1024) + 'MB',
    rss: Math.round(memUsage.rss / 1024 / 1024) + 'MB',
  };

  // 전체 상태 결정
  const hasError = Object.values(health.checks).some((check) => check.status === 'error');
  health.status = hasError ? 'degraded' : 'ok';

  return res.status(hasError ? 503 : 200).json(health);
}
