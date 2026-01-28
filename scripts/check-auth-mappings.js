/**
 * auth_mappings 컬렉션 확인 스크립트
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

async function checkAuthMappings() {
  console.log('auth_mappings 컬렉션 확인...\n');

  const snapshot = await db.collection('auth_mappings').get();

  console.log(`총 ${snapshot.size}개의 문서:\n`);

  snapshot.forEach(doc => {
    console.log(`ID: ${doc.id}`);
    console.log(`  userId: ${doc.data().userId}`);
    console.log(`  type: ${doc.data().type}`);
    console.log('');
  });
}

checkAuthMappings().catch(console.error);
