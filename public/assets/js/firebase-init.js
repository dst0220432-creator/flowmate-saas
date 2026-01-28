/**
 * Firebase Client 초기화
 * Flow Mate - 영어학원 SaaS 플랫폼
 */

// Firebase 설정
const firebaseConfig = {
  apiKey: 'AIzaSyAgMNqCCyBRtUB5MGC_eqSaNtRPhu4dDrw',
  authDomain: 'flowmate-44103.firebaseapp.com',
  projectId: 'flowmate-44103',
  storageBucket: 'flowmate-44103.firebasestorage.app',
  messagingSenderId: '568897518912',
  appId: '1:568897518912:web:950b5194188e6aed538ea5',
  measurementId: 'G-MCDBKZJE9Y',
};

// Firebase 초기화
firebase.initializeApp(firebaseConfig);

// Auth 인스턴스
const auth = firebase.auth();

// 한국어 설정
auth.languageCode = 'ko';

// Auth 상태 변경 리스너
let currentUser = null;
let authStateResolve = null;
const authStatePromise = new Promise((resolve) => {
  authStateResolve = resolve;
});

auth.onAuthStateChanged((user) => {
  currentUser = user;
  if (authStateResolve) {
    authStateResolve(user);
    authStateResolve = null;
  }

  // 커스텀 이벤트 발생
  window.dispatchEvent(new CustomEvent('authStateChanged', { detail: { user } }));
});

/**
 * Auth 상태 대기
 */
async function waitForAuth() {
  return authStatePromise;
}

/**
 * 현재 사용자 가져오기
 */
function getCurrentUser() {
  return currentUser;
}

/**
 * ID Token 가져오기
 */
async function getIdToken() {
  if (!currentUser) return null;
  return currentUser.getIdToken();
}

/**
 * 로그아웃
 */
async function signOut() {
  await auth.signOut();
  localStorage.removeItem('flowmate_user');
  localStorage.removeItem('flowmate_academy');
}

// 전역 노출
window.FlowMate = window.FlowMate || {};
window.FlowMate.auth = {
  waitForAuth,
  getCurrentUser,
  getIdToken,
  signOut,
  instance: auth,
};
