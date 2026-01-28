/**
 * Flow Mate 서버
 * Express로 API 라우팅 처리
 *
 * 환경별 설정:
 * - development: 로컬 개발 서버 (npm run dev)
 * - production: 프로덕션 서버 (npm run start:prod)
 */

// 환경 변수 로드 (환경별 .env 파일)
import { config as dotenvConfig } from 'dotenv';
const envFile = process.env.NODE_ENV === 'production'
  ? '.env.production'
  : '.env.development';
dotenvConfig({ path: envFile });
// 폴백: 기본 .env 파일
dotenvConfig();

import express from 'express';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import registerRoutes from './routes/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';
const CORS_ORIGINS = process.env.CORS_ORIGINS || '*';

// 시작 로그
console.log(`========================================`);
console.log(`Flow Mate Server`);
console.log(`Environment: ${NODE_ENV}`);
console.log(`Port: ${PORT}`);
console.log(`CORS: ${CORS_ORIGINS}`);
console.log(`========================================`);

// Body parser (요청 크기 제한 추가)
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// 보안 헤더 미들웨어
app.use((req, res, next) => {
  // XSS 방지
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-XSS-Protection', '1; mode=block');

  // Clickjacking 방지
  res.setHeader('X-Frame-Options', 'DENY');

  // Referrer 정책
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // 권한 정책 (카메라, 마이크 등 비활성화)
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  // Content Security Policy (CSP) - XSS 및 데이터 인젝션 공격 방지
  const cspDirectives = [
    "default-src 'self'",
    // 스크립트: 자체 + Firebase + Google APIs
    "script-src 'self' 'unsafe-inline' https://*.googleapis.com https://*.gstatic.com https://*.firebaseio.com",
    // 스타일: 자체 + 인라인 (기존 HTML 호환) + Google Fonts
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    // 폰트: 자체 + Google Fonts
    "font-src 'self' https://fonts.gstatic.com data:",
    // 이미지: 자체 + Firebase Storage + data URI
    "img-src 'self' https://*.googleapis.com https://*.googleusercontent.com data: blob:",
    // API 연결: 자체 + Firebase + 알리고 SMS
    "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.cloudfunctions.net wss://*.firebaseio.com https://apis.aligo.in",
    // 프레임: 없음 (Clickjacking 방지)
    "frame-ancestors 'none'",
    // 폼 액션: 자체만
    "form-action 'self'",
    // 기본 URI: 자체만
    "base-uri 'self'",
    // 객체/플러그인: 없음
    "object-src 'none'",
  ];

  // HTML 페이지에만 CSP 적용 (API는 제외)
  if (!req.path.startsWith('/api/')) {
    res.setHeader('Content-Security-Policy', cspDirectives.join('; '));
  }

  // 프로덕션에서 HSTS 활성화
  if (NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  next();
});

// CORS (환경별 설정 - 보안 강화)
app.use((req, res, next) => {
  const origin = req.headers.origin;

  // 개발 환경에서만 와일드카드 허용
  if (NODE_ENV === 'development') {
    res.header('Access-Control-Allow-Origin', origin || '*');
    res.header('Access-Control-Allow-Credentials', 'true');
  } else {
    // 프로덕션: 명시된 도메인만 허용
    const allowedOrigins = CORS_ORIGINS.split(',').map(s => s.trim()).filter(s => s !== '*');

    if (origin && allowedOrigins.includes(origin)) {
      res.header('Access-Control-Allow-Origin', origin);
      res.header('Access-Control-Allow-Credentials', 'true');
    } else if (allowedOrigins.length === 0) {
      // CORS_ORIGINS가 설정되지 않은 경우 Same-Origin만 허용
      // Access-Control-Allow-Origin 헤더를 설정하지 않음
    }
  }

  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  // Note: CSRF 토큰 헤더 제거 - Bearer 토큰 인증 사용으로 CSRF 공격에 안전
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.header('Access-Control-Max-Age', '86400'); // 24시간 캐시

  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// 요청 로깅 (개발 환경에서만)
if (NODE_ENV === 'development') {
  app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
    next();
  });
}

// API 라우트 동적 로딩
const loadHandler = async (path) => {
  const module = await import(path);
  return module.default;
};

// 라우트 등록
registerRoutes(app, loadHandler);

// 정적 파일 서빙
app.use(express.static(join(__dirname, 'public')));

// SPA 폴백
app.get('*', (req, res) => {
  // 학원 코드 라우팅
  if (req.path.match(/^\/[A-Z]+\/login$/)) {
    return res.sendFile(join(__dirname, 'public', 'login.html'));
  }
  // 법적 문서
  if (req.path.startsWith('/legal/')) {
    const file = join(__dirname, 'public', req.path);
    return res.sendFile(file, (err) => {
      if (err) res.sendFile(join(__dirname, 'public', 'index.html'));
    });
  }
  res.sendFile(join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
