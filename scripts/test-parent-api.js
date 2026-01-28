/**
 * 학부모 API 테스트 스크립트
 */
import dotenv from 'dotenv';
dotenv.config({ path: '.env.development' });
dotenv.config({ path: '.env.local' });

import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fetch from 'node-fetch';

const serviceAccount = {
  projectId: process.env.FIREBASE_PROJECT_ID || 'flowmate-44103',
  clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
};

initializeApp({ credential: cert(serviceAccount) });
const auth = getAuth();

const BASE_URL = 'http://localhost:3000';

async function testParentAPIs() {
  console.log('=== 학부모 API 테스트 ===\n');

  // 1. 로그인
  console.log('1. 학부모 로그인 (010-9876-5432)...');
  const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loginId: '010-9876-5432', password: '1234' })
  });
  const loginData = await loginRes.json();

  if (!loginData.ok) {
    console.log('  ❌ 로그인 실패:', loginData);
    return;
  }
  console.log('  ✅ 로그인 성공:', loginData.user.name);

  // 2. Custom Token으로 ID Token 생성 (테스트용으로 직접 생성)
  console.log('\n2. ID Token 생성...');
  const userId = loginData.user.id;
  const idToken = await auth.createCustomToken(userId, {
    type: 'parent',
    parentId: loginData.user.parentId
  });

  // Admin SDK에서 직접 verify할 수 있는 토큰 생성
  // 실제로는 클라이언트에서 signInWithCustomToken 후 getIdToken을 해야 함
  // 테스트를 위해 직접 API 호출에 사용할 mock 토큰 생성

  // API 테스트를 위한 임시 방법: verifyToken 호출을 우회
  // 대신 auth_mappings를 직접 조회하여 테스트

  console.log('  ID Token:', idToken.substring(0, 50) + '...');

  // 3. 학생 목록 조회 API 테스트 (토큰 인증 필요)
  console.log('\n3. 학생 목록 조회...');
  console.log('   (참고: API 테스트는 브라우저에서 실제 Firebase Auth를 통해 수행해야 합니다)');

  // 4. Firestore에서 직접 데이터 확인
  console.log('\n4. Firestore 데이터 직접 확인...');

  const { getFirestore } = await import('firebase-admin/firestore');
  const db = getFirestore();

  // parents 컬렉션에서 학부모 정보 조회
  const parentDoc = await db.collection('parents').doc(loginData.user.parentId).get();
  if (parentDoc.exists) {
    const parentData = parentDoc.data();
    console.log('  학부모 정보:', {
      name: parentData.name,
      phone1: parentData.phone1
    });

    // enrollments에서 해당 전화번호로 등록된 학생 찾기
    const academiesSnap = await db.collection('academies').get();

    for (const academyDoc of academiesSnap.docs) {
      console.log(`\n  학원: ${academyDoc.data().name} (${academyDoc.id})`);

      const enrollmentsSnap = await db
        .collection('academies').doc(academyDoc.id)
        .collection('enrollments')
        .where('parentPhone', '==', parentData.phone1)
        .where('status', '==', 'active')
        .get();

      if (enrollmentsSnap.size > 0) {
        console.log(`    등록된 학생 ${enrollmentsSnap.size}명:`);
        enrollmentsSnap.forEach(doc => {
          const data = doc.data();
          console.log(`      - ${data.studentName} (ID: ${doc.id})`);
        });
      } else {
        console.log('    등록된 학생 없음');
      }
    }
  } else {
    console.log('  ❌ 학부모 문서를 찾을 수 없음');
  }

  console.log('\n=== 테스트 완료 ===');
  console.log('\n브라우저에서 http://localhost:3000/login.html 에서 010-9876-5432 / 1234 로 로그인하여 확인하세요.');
}

testParentAPIs().catch(console.error);
