/**
 * API 테스트 스크립트
 * Firebase Admin SDK를 사용하여 테스트용 ID 토큰을 생성하고 API를 테스트합니다.
 */

import 'dotenv/config';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

// Firebase Admin 초기화
if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    })
  });
}

const auth = getAuth();
const BASE_URL = 'http://localhost:3000';

// 테스트 데이터
const TEST_DATA = {
  academyId: 'MezhY18eZ9bnzZmgFIuL',
  academyAdminUid: 'IjNvYLWdHPCTi9lLu4uW',
  superadminUid: 'P1LGdWvrqJmBcJBJXsIR',
  parentUid: 'R3VDNzDfFICVkCJ1XHXi',
};

async function createTestToken(uid, claims = {}) {
  const customToken = await auth.createCustomToken(uid, claims);
  // 실제 ID 토큰 대신 커스텀 토큰에서 직접 테스트
  // (서버에서 verifyIdToken 대신 verifyCustomToken을 사용하거나
  //  테스트용으로 커스텀 토큰을 신뢰하도록 설정 필요)
  return customToken;
}

async function testAPI(name, method, url, token, body = null) {
  console.log(`\n📌 Testing: ${name}`);
  console.log(`   ${method} ${url}`);

  try {
    const options = {
      method,
      headers: {
        'Content-Type': 'application/json',
      }
    };

    if (token) {
      options.headers['Authorization'] = `Bearer ${token}`;
    }

    if (body) {
      options.body = JSON.stringify(body);
    }

    const res = await fetch(`${BASE_URL}${url}`, options);
    const data = await res.json();

    if (data.ok || res.ok) {
      console.log(`   ✅ Success: ${JSON.stringify(data).slice(0, 200)}...`);
      return { success: true, data };
    } else {
      console.log(`   ❌ Failed: ${data.message || data.error || JSON.stringify(data)}`);
      return { success: false, data };
    }
  } catch (error) {
    console.log(`   ❌ Error: ${error.message}`);
    return { success: false, error: error.message };
  }
}

async function runTests() {
  console.log('='.repeat(60));
  console.log('🚀 Flow Mate API 테스트 시작');
  console.log('='.repeat(60));

  // 1. 로그인 테스트
  console.log('\n\n📂 1. 로그인 API 테스트');
  console.log('-'.repeat(40));

  await testAPI(
    '슈퍼관리자 로그인',
    'POST',
    '/api/auth/login',
    null,
    { loginId: 'admin@flowmate.com', password: 'admin123!' }
  );

  const academyLoginResult = await testAPI(
    '학원관리자 로그인',
    'POST',
    '/api/auth/login',
    null,
    { loginId: 'apple@flowmate.com', password: 'apple123!' }
  );

  await testAPI(
    '학부모 로그인',
    'POST',
    '/api/auth/login',
    null,
    { loginId: '010-1234-8426', password: 'parent123!' }
  );

  // 토큰 추출 (실제 ID 토큰이 아닌 커스텀 토큰이므로 제한적)
  const academyToken = academyLoginResult.data?.customToken;

  // 2. 학원 API 테스트 (토큰 없이 기본 테스트)
  console.log('\n\n📂 2. 학원 정보 API 테스트');
  console.log('-'.repeat(40));

  // 토큰 검증을 위해 Firebase ID 토큰이 필요한데,
  // 테스트 환경에서는 Firebase Auth SDK가 없으므로
  // 서버에서 테스트용 토큰을 직접 생성

  const testIdToken = await auth.createCustomToken(TEST_DATA.academyAdminUid, { type: 'academy_admin' });

  // 테스트용으로 커스텀 토큰 대신 직접 테스트 모드 확인
  console.log('\n⚠️  참고: Firebase ID Token이 필요한 API는 브라우저에서 테스트해야 합니다.');
  console.log('   로컬 서버: http://localhost:3000');
  console.log('   - 슈퍼관리자: http://localhost:3000/superadmin/');
  console.log('   - 학원관리자: http://localhost:3000/academy/');
  console.log('   - 학부모: http://localhost:3000/parent/');

  // 3. 공개 API 테스트
  console.log('\n\n📂 3. 공개 API 테스트');
  console.log('-'.repeat(40));

  await testAPI(
    '학원 정보 조회 (by code)',
    'GET',
    `/api/academy/info?code=APPLE`,
    null
  );

  // 4. 결과 요약
  console.log('\n\n' + '='.repeat(60));
  console.log('📊 테스트 완료');
  console.log('='.repeat(60));
  console.log('\n인증이 필요한 API는 브라우저에서 직접 테스트하세요:');
  console.log('\n테스트 계정:');
  console.log('  - 슈퍼관리자: admin@flowmate.com / admin123!');
  console.log('  - 학원관리자: apple@flowmate.com / apple123!');
  console.log('  - 강사: teacher@flowmate.com / teacher123!');
  console.log('  - 학부모: 010-1234-8426 / parent123!');
}

runTests().catch(console.error);
