/**
 * Firebase Admin SDK 초기화
 * Flow Mate - 영어학원 SaaS 플랫폼
 */
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';

let db = null;
let auth = null;
let initError = null;

try {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (!projectId || !clientEmail || !privateKey) {
    initError = 'Firebase 환경변수가 설정되지 않았습니다';
    console.error('[FIREBASE] Missing environment variables:', JSON.stringify({
      hasProjectId: !!projectId,
      hasClientEmail: !!clientEmail,
      hasPrivateKey: !!privateKey,
    }));
  } else {
    const serviceAccount = { projectId, clientEmail, privateKey };

    // 중복 초기화 방지
    if (!getApps().length) {
      initializeApp({ credential: cert(serviceAccount) });
    }

    db = getFirestore();
    auth = getAuth();
  }
} catch (error) {
  initError = error.message || 'Firebase 초기화 실패';
  console.error('[FIREBASE] Initialization error:', error.message);
}

// 초기화 상태 확인 함수
export function isFirebaseInitialized() {
  return db !== null && auth !== null;
}

export function getInitError() {
  return initError;
}

export { db, auth, FieldValue, Timestamp };

// 컬렉션 참조 헬퍼 (초기화 실패 시 null 반환 대신 에러 throw)
function requireDb() {
  if (!db) {
    throw new Error(initError || 'Firebase가 초기화되지 않았습니다');
  }
  return db;
}

export const collections = {
  // 전역 컬렉션
  users: () => requireDb().collection('users'),
  parents: () => requireDb().collection('parents'),
  students: () => requireDb().collection('students'),
  authMappings: () => requireDb().collection('auth_mappings'),
  superadmins: () => requireDb().collection('superadmins'),

  // 학원 컬렉션
  academies: () => requireDb().collection('academies'),
  academy: (academyId) => requireDb().collection('academies').doc(academyId),

  // 학원 하위 컬렉션
  staff: (academyId) => requireDb().collection('academies').doc(academyId).collection('staff'),
  classes: (academyId) => requireDb().collection('academies').doc(academyId).collection('classes'),
  enrollments: (academyId) => requireDb().collection('academies').doc(academyId).collection('enrollments'),
  // attendance는 월별 하위 컬렉션: attendance/{month}/records
  attendance: (academyId, month) => {
    if (month) {
      return requireDb().collection('academies').doc(academyId).collection('attendance').doc(month).collection('records');
    }
    return requireDb().collection('academies').doc(academyId).collection('attendance');
  },
  // 출석부 시트: attendance/{month}/sheets/{classId}
  attendanceSheet: (academyId, month, classId) => {
    return requireDb().collection('academies').doc(academyId)
      .collection('attendance').doc(month).collection('sheets').doc(classId);
  },
  tuition: (academyId) => requireDb().collection('academies').doc(academyId).collection('tuition'),
  tuitionAssignments: (academyId, month) => {
    return requireDb().collection('academies').doc(academyId)
      .collection('tuition').doc('assignments').collection(month);
  },
  payments: (academyId) => requireDb().collection('academies').doc(academyId).collection('payments'),
  invoices: (academyId) => requireDb().collection('academies').doc(academyId).collection('invoices'),

  // 숙제
  homework: (academyId) => requireDb().collection('academies').doc(academyId).collection('homework'),
  homeworkSubmissions: (academyId, homeworkId) => {
    return requireDb().collection('academies').doc(academyId)
      .collection('homework').doc(homeworkId).collection('submissions');
  },

  // 메시지/대화
  conversations: (academyId) => requireDb().collection('academies').doc(academyId).collection('conversations'),
  messages: (academyId, conversationId) => {
    return requireDb().collection('academies').doc(academyId)
      .collection('conversations').doc(conversationId).collection('messages');
  },

  // 전역 설정
  settings: () => requireDb().collection('platform_settings'),
};
