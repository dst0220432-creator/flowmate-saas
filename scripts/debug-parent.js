/**
 * 학부모 데이터 디버깅 스크립트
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

async function debugParent() {
  console.log('=== 학부모 데이터 디버깅 ===\n');

  // 1. auth_mappings에서 학부모2 찾기
  const phoneClean = '01098765432';
  const mappingDoc = await db.collection('auth_mappings').doc(`phone_${phoneClean}`).get();

  if (!mappingDoc.exists) {
    console.log('❌ auth_mapping not found for phone:', phoneClean);
    return;
  }

  const mapping = mappingDoc.data();
  console.log('1. auth_mapping:', mapping);

  // 2. users 컬렉션에서 사용자 정보 조회
  const userDoc = await db.collection('users').doc(mapping.userId).get();
  if (!userDoc.exists) {
    console.log('❌ user not found:', mapping.userId);
    return;
  }

  const userData = userDoc.data();
  console.log('\n2. user data:', userData);

  // 3. parentId로 parents 컬렉션 조회
  if (userData.parentId) {
    const parentDoc = await db.collection('parents').doc(userData.parentId).get();
    if (parentDoc.exists) {
      console.log('\n3. parent data:', parentDoc.data());
    } else {
      console.log('\n3. ❌ parent not found:', userData.parentId);
    }
  } else {
    console.log('\n3. ❌ No parentId in user data');
  }

  // 4. enrollments에서 해당 전화번호로 등록된 학생 찾기
  console.log('\n4. Searching enrollments...');
  const academiesSnap = await db.collection('academies').get();

  for (const academyDoc of academiesSnap.docs) {
    console.log(`\n  Academy: ${academyDoc.data().name} (${academyDoc.id})`);

    // parentPhone으로 검색
    const enrollmentsSnap = await db.collection('academies').doc(academyDoc.id)
      .collection('enrollments')
      .where('parentPhone', '==', phoneClean)
      .get();

    console.log(`    Found ${enrollmentsSnap.size} enrollments with parentPhone=${phoneClean}`);

    enrollmentsSnap.forEach(doc => {
      console.log(`      - ${doc.id}: ${doc.data().studentName} (status: ${doc.data().status})`);
    });

    // 전화번호 형식 확인 (하이픈 포함)
    const enrollmentsSnap2 = await db.collection('academies').doc(academyDoc.id)
      .collection('enrollments')
      .where('parentPhone', '==', '010-9876-5432')
      .get();

    if (enrollmentsSnap2.size > 0) {
      console.log(`    Found ${enrollmentsSnap2.size} enrollments with parentPhone=010-9876-5432 (with dashes)`);
      enrollmentsSnap2.forEach(doc => {
        console.log(`      - ${doc.id}: ${doc.data().studentName}`);
      });
    }
  }
}

debugParent().catch(console.error);
