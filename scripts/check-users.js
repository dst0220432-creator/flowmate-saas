/**
 * users 컬렉션 확인 스크립트
 */
import dotenv from 'dotenv';
dotenv.config({ path: '.env.development' });
dotenv.config({ path: '.env.local' });
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const serviceAccount = {
  projectId: process.env.FIREBASE_PROJECT_ID || 'flowmate-44103',
  clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
};

initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();

async function checkUsers() {
  console.log('users 컬렉션 확인...\n');

  const snapshot = await db.collection('users').get();

  console.log(`총 ${snapshot.size}개의 문서:\n`);

  snapshot.forEach(doc => {
    const data = doc.data();
    console.log(`ID: ${doc.id}`);
    console.log(`  type: ${data.type}`);
    console.log(`  email: ${data.email || 'N/A'}`);
    console.log(`  status: ${data.status}`);
    if (data.studentId) console.log(`  studentId: ${data.studentId}`);
    if (data.parentId) console.log(`  parentId: ${data.parentId}`);
    console.log('');
  });

  // 특정 학생 ID 확인
  const testIds = ['AdECjR2LHKCjIy5UI9ey', 'gMJmksRAwZNZoHOpeUpK'];
  console.log('\n테스트할 학생 users 확인:');
  for (const id of testIds) {
    const doc = await db.collection('users').doc(id).get();
    if (doc.exists) {
      console.log(`✅ ${id} exists:`, doc.data().type);
    } else {
      console.log(`❌ ${id} NOT FOUND`);
    }
  }
}

checkUsers().catch(console.error);
