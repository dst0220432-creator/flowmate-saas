# Flow Mate

영어학원 관리 SaaS 플랫폼

## 개요

Flow Mate는 영어학원의 효율적인 운영을 위한 통합 관리 시스템입니다.

### 주요 기능

- **학원 관리**: 반/학생/강사 관리, 시간표 설정
- **출결 관리**: 태블릿 출석 체크, SMS 알림, 보강 관리
- **수업료 관리**: 청구서 발송, 온라인 결제, 할인 적용
- **AI 도구**: 변형문제 생성, 레벨테스트, 학생 리포트
- **학부모/학생 앱**: 출결 확인, 숙제 제출, 공지 확인

## 기술 스택

| 분류 | 기술 |
|------|------|
| Runtime | Node.js 20+ (ES Modules) |
| Framework | Express.js |
| Database | Firebase Firestore |
| Auth | Firebase Auth + Custom Token |
| AI | Google Gemini API |
| SMS | 알리고 API |
| Payment | 페이썸 API |

## 시작하기

### 요구사항

- Node.js 20.x 이상
- Firebase 프로젝트
- (선택) 알리고 SMS 계정
- (선택) 페이썸 결제 계정

### 설치

```bash
# 저장소 클론
git clone https://github.com/your-repo/academy-saas.git
cd academy-saas

# 의존성 설치
npm install

# 환경변수 설정
cp .env.development.example .env.development
# .env.development 파일 편집
```

### 환경변수

```env
# Firebase Admin SDK (필수)
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_CLIENT_EMAIL=your-service-account@...
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"

# 서버 설정
NODE_ENV=development
PORT=3000
CORS_ORIGINS=http://localhost:3000

# SMS (선택)
ALIGO_API_KEY=your-api-key
ALIGO_USER_ID=your-user-id
ALIGO_SENDER=01012345678

# 결제 (선택)
PAYSSAM_API_URL=https://api.payssam.kr
PAYSSAM_API_KEY=your-api-key

# AI (선택)
GOOGLE_API_KEY=your-google-api-key
```

### 실행

```bash
# 개발 서버
npm run dev

# 프로덕션 서버
npm run start:prod

# 테스트 데이터 생성
npm run seed
```

## 프로젝트 구조

```
academy-saas/
├── api/                    # API 핸들러
│   ├── _core/              # 공통 유틸리티
│   │   ├── auth.js         # 인증 유틸리티
│   │   ├── firebase.js     # Firebase 초기화
│   │   ├── logger.js       # 로깅 유틸리티
│   │   ├── rateLimiter.js  # Rate Limiting
│   │   └── validation.js   # 입력 검증
│   ├── auth/               # 인증 API
│   ├── academy/            # 학원 관리 API
│   ├── parent/             # 학부모 API
│   ├── student/            # 학생 API
│   └── tools/              # AI 도구 API
├── routes/                 # Express 라우트 정의
├── public/                 # 정적 파일 (HTML, CSS, JS)
├── scripts/                # 유틸리티 스크립트
├── tests/                  # 테스트 파일
├── docs/                   # API 문서
├── server.js               # Express 서버
└── firestore.rules         # Firestore 보안 규칙
```

## API 문서

API 문서는 `docs/api-spec.yaml` (OpenAPI 3.0)을 참조하세요.

### 주요 엔드포인트

| 메서드 | 경로 | 설명 |
|--------|------|------|
| GET | /api/health | 서비스 상태 확인 |
| POST | /api/auth/login | 로그인 |
| POST | /api/auth/register | 학부모 회원가입 |
| GET | /api/academy/students | 학생 목록 |
| POST | /api/academy/attendance/tag | 출석 태깅 |

## 테스트

```bash
# 전체 테스트
npm test

# 감시 모드
npm run test:watch

# 커버리지 리포트
npm run test:coverage
```

## 배포

### Vercel 배포

```bash
# Vercel CLI 설치
npm i -g vercel

# 배포
vercel

# 프로덕션 배포
vercel --prod
```

### 환경변수 설정 (Vercel)

```bash
vercel env add FIREBASE_PROJECT_ID
vercel env add FIREBASE_CLIENT_EMAIL
vercel env add FIREBASE_PRIVATE_KEY
```

## 사용자 역할

| 역할 | 설명 | 로그인 ID |
|------|------|-----------|
| 슈퍼관리자 | 플랫폼 전체 관리 | 이메일 |
| 학원관리자 | 학원 운영 관리 | 이메일 |
| 강사 | 수업/출결 관리 | 이메일 |
| 학부모 | 자녀 정보 확인 | 전화번호 (010-xxxx-xxxx) |
| 학생 | 숙제/공지 확인 | 학원코드-전화번호8자리-순번 |

## 보안

- PBKDF2 비밀번호 해싱 (10,000 iterations)
- Rate Limiting (SMS, 로그인)
- CORS 환경별 제어
- 보안 헤더 (HSTS, CSP, X-Frame-Options 등)
- Firestore 보안 규칙

## 라이선스

Proprietary - All Rights Reserved

## 문의

- 기술 지원: support@flowmate.kr
- 버그 리포트: GitHub Issues
