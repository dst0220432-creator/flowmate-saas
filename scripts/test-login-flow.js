/**
 * 로그인 흐름 테스트 스크립트
 */
import dotenv from 'dotenv';
dotenv.config({ path: '.env.development' });
dotenv.config({ path: '.env.local' });
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import crypto from 'crypto';

const serviceAccount = {
  projectId: process.env.FIREBASE_PROJECT_ID || 'flowmate-44103',
  clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
};

initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();

function verifyPassword(password, storedHash, storedSalt) {
  const hash = crypto.pbkdf2Sync(password, storedSalt, 10000, 64, 'sha512').toString('hex');
  return hash === storedHash;
}

async function testLogin(loginId, password) {
  console.log(`\n테스트: ${loginId}`);
  console.log('-'.repeat(40));

  // 1. auth_mapping 조회
  let mappingKey;
  if (loginId.includes('@')) {
    mappingKey = `email_${loginId.toLowerCase()}`;
  } else if (loginId.includes('-')) {
    mappingKey = `local_${loginId.toUpperCase()}`;
  } else {
    const phoneClean = loginId.replace(/[^0-9]/g, '');
    mappingKey = `phone_${phoneClean}`;
  }

  console.log(`1. auth_mapping 조회: ${mappingKey}`);
  const mappingDoc = await db.collection('auth_mappings').doc(mappingKey).get();

  if (!mappingDoc.exists) {
    console.log(`   ❌ auth_mapping 없음`);
    return;
  }

  const mapping = mappingDoc.data();
  console.log(`   ✅ userId: ${mapping.userId}`);

  // 2. users 컬렉션 조회
  console.log(`2. users 컬렉션 조회: ${mapping.userId}`);
  const userDoc = await db.collection('users').doc(mapping.userId).get();

  if (!userDoc.exists) {
    console.log(`   ❌ user 없음`);
    return;
  }

  const user = userDoc.data();
  console.log(`   ✅ type: ${user.type}, status: ${user.status}`);

  // 3. 비밀번호 검증
  console.log(`3. 비밀번호 검증`);
  const isValid = verifyPassword(password, user.passwordHash, user.passwordSalt);
  if (isValid) {
    console.log(`   ✅ 비밀번호 일치`);
  } else {
    console.log(`   ❌ 비밀번호 불일치`);
  }

  console.log(`\n결과: ${isValid ? '로그인 성공' : '로그인 실패'}`);
}

async function main() {
  console.log('로그인 흐름 테스트\n');

  // 테스트 케이스
  await testLogin('admin@flowmate.com', 'admin123!');
  await testLogin('apple@flowmate.com', 'apple123!');
  await testLogin('010-1234-8426', 'parent123!');
  await testLogin('010-9876-5432', 'parent123!');
  await testLogin('APPLE-12348426-01', 'student123!');
  await testLogin('APPLE-98765432-01', 'student123!');
  await testLogin('APPLE-98765432-02', 'student123!');
}

main().catch(console.error);
