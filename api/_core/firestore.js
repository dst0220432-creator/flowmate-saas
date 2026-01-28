/**
 * Firestore 헬퍼 함수
 * Flow Mate - 영어학원 SaaS 플랫폼
 */
import { db, FieldValue, Timestamp, collections } from './firebase.js';

/**
 * 문서 생성 (자동 ID)
 */
export async function createDoc(collectionRef, data) {
  const docRef = await collectionRef.add({
    ...data,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  return docRef.id;
}

/**
 * 문서 생성 (지정 ID)
 */
export async function setDoc(docRef, data, merge = false) {
  await docRef.set(
    {
      ...data,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge }
  );
  return docRef.id;
}

/**
 * 문서 업데이트
 */
export async function updateDoc(docRef, data) {
  await docRef.update({
    ...data,
    updatedAt: FieldValue.serverTimestamp(),
  });
}

/**
 * 문서 가져오기
 */
export async function getDoc(docRef) {
  const doc = await docRef.get();
  if (!doc.exists) return null;
  return { id: doc.id, ...doc.data() };
}

/**
 * 컬렉션 쿼리
 */
export async function queryDocs(query) {
  const snapshot = await query.get();
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

/**
 * 페이지네이션 쿼리
 */
export async function queryDocsPaginated(query, limit = 20, startAfterDoc = null) {
  let q = query.limit(limit);
  if (startAfterDoc) {
    q = q.startAfter(startAfterDoc);
  }
  const snapshot = await q.get();
  const docs = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  const lastDoc = snapshot.docs[snapshot.docs.length - 1] || null;
  return { docs, lastDoc, hasMore: docs.length === limit };
}

/**
 * 배치 작업
 */
export function createBatch() {
  return db.batch();
}

/**
 * 트랜잭션 실행
 */
export async function runTransaction(callback) {
  return db.runTransaction(callback);
}

/**
 * 카운터 증가 (원자적)
 */
export async function incrementCounter(docRef, field, delta = 1) {
  await docRef.update({
    [field]: FieldValue.increment(delta),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

/**
 * 배열에 요소 추가 (중복 방지)
 */
export async function arrayUnion(docRef, field, values) {
  await docRef.update({
    [field]: FieldValue.arrayUnion(...(Array.isArray(values) ? values : [values])),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

/**
 * 배열에서 요소 제거
 */
export async function arrayRemove(docRef, field, values) {
  await docRef.update({
    [field]: FieldValue.arrayRemove(...(Array.isArray(values) ? values : [values])),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

/**
 * 학원 코드로 학원 찾기
 */
export async function getAcademyByCode(code) {
  const snapshot = await collections
    .academies()
    .where('code', '==', code.toUpperCase())
    .limit(1)
    .get();

  if (snapshot.empty) return null;
  const doc = snapshot.docs[0];
  return { id: doc.id, ...doc.data() };
}

/**
 * 인증 매핑 조회
 */
export async function getAuthMapping(mappingKey) {
  const doc = await collections.authMappings().doc(mappingKey).get();
  if (!doc.exists) return null;
  return doc.data();
}

/**
 * 인증 매핑 생성/업데이트
 */
export async function setAuthMapping(mappingKey, userId, type) {
  await collections.authMappings().doc(mappingKey).set({
    userId,
    type,
    createdAt: FieldValue.serverTimestamp(),
  });
}

/**
 * 로컬 ID 생성 (학원코드-전화번호8자리-순번)
 */
export function generateLocalId(academyCode, phone, sequence) {
  // 전화번호에서 010 제외한 8자리
  const phone8 = phone.replace(/[^0-9]/g, '').slice(-8);
  const seq = String(sequence).padStart(2, '0');
  return `${academyCode.toUpperCase()}-${phone8}-${seq}`;
}

/**
 * 순번 가져오기 및 증가
 */
export async function getNextSequence(academyId, phone) {
  const phone8 = phone.replace(/[^0-9]/g, '').slice(-8);
  const counterRef = collections.academy(academyId).collection('counters').doc(`phone_${phone8}`);

  return runTransaction(async (transaction) => {
    const doc = await transaction.get(counterRef);
    const currentSeq = doc.exists ? doc.data().value : 0;
    const nextSeq = currentSeq + 1;

    transaction.set(counterRef, { value: nextSeq }, { merge: true });
    return nextSeq;
  });
}

export { FieldValue, Timestamp };
