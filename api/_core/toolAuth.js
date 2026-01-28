/**
 * AI 도구 인증/크레딧 관리
 * Flow Mate - 영어학원 SaaS 플랫폼
 */
import { db, collections, FieldValue, isFirebaseInitialized } from './firebase.js';
import { verifyToken } from './auth.js';

/**
 * 도구 사용 권한 확인 (학원관리자 또는 강사)
 */
export async function requireToolAccess(req) {
  // Firebase 초기화 확인
  if (!isFirebaseInitialized()) {
    return { ok: false, status: 500, error: 'SERVER_CONFIG_ERROR' };
  }

  // 토큰 검증
  const auth = await verifyToken(req);
  if (!auth.ok) {
    return { ok: false, status: 401, error: auth.error || 'UNAUTHORIZED' };
  }

  const user = auth.user;

  // 슈퍼관리자, 학원관리자, 강사만 도구 사용 가능
  if (!['superadmin', 'academy_admin', 'teacher'].includes(user.type)) {
    return { ok: false, status: 403, error: 'NOT_AUTHORIZED' };
  }

  // academyId 필수 (슈퍼관리자 제외)
  if (user.type !== 'superadmin' && !user.academyId) {
    return { ok: false, status: 400, error: 'NO_ACADEMY_ID' };
  }

  return {
    ok: true,
    user,
    academyId: user.academyId,
    email: user.email
  };
}

/**
 * AI 크레딧 차감
 */
export async function deductAICredits(academyId, amount) {
  if (!academyId) throw new Error('NO_ACADEMY_ID');

  const academyRef = collections.academies().doc(academyId);
  const academyDoc = await academyRef.get();

  if (!academyDoc.exists) {
    throw new Error('ACADEMY_NOT_FOUND');
  }

  const academy = academyDoc.data();
  const currentBalance = academy.aiCredits?.balance || 0;

  if (currentBalance < amount) {
    throw new Error('INSUFFICIENT_CREDITS');
  }

  // 크레딧 차감
  await academyRef.update({
    'aiCredits.balance': FieldValue.increment(-Math.abs(amount)),
    'aiCredits.lastUsedAt': FieldValue.serverTimestamp()
  });

  return currentBalance - amount;
}

/**
 * AI 크레딧 조회
 */
export async function getAICredits(academyId) {
  if (!academyId) return { balance: 0, monthlyLimit: 0 };

  const academyDoc = await collections.academies().doc(academyId).get();
  if (!academyDoc.exists) return { balance: 0, monthlyLimit: 0 };

  const academy = academyDoc.data();
  return {
    balance: academy.aiCredits?.balance || 0,
    monthlyLimit: academy.aiCredits?.monthlyLimit || 0
  };
}

/**
 * 도구별 비용 설정
 */
export const TOOL_COSTS = {
  variants: 8,        // 변형문제 생성
  grammar: 3,         // 문법 첨삭
  'sentence-analyzer': 3, // 문장 분석
  'monthly-report': 4,    // 월간 리포트
  'level-test': 10,   // 레벨테스트
  'chunk-translator': 2,  // 청크 번역
  'wrong-sentence': 3     // 틀린 문장 만들기
};

/**
 * 도구 비용 조회
 */
export function getToolCost(toolKey, defaultCost = 5) {
  return TOOL_COSTS[toolKey] || defaultCost;
}

// leveltest.js 호환용 별칭
export const TOOL_CREDITS = TOOL_COSTS;

/**
 * 도구 인증 확인 + 크레딧 잔액 반환 (leveltest.js 호환)
 */
export async function verifyToolAuth(academyId, toolKey) {
  if (!academyId) {
    return { ok: false, error: 'NO_ACADEMY_ID', message: '학원 ID가 필요합니다' };
  }

  const credits = await getAICredits(academyId);
  const cost = getToolCost(toolKey);

  if (credits.balance < cost) {
    return {
      ok: false,
      error: 'INSUFFICIENT_CREDITS',
      message: '크레딧이 부족합니다',
      requiredCredits: cost,
      currentCredits: credits.balance
    };
  }

  return {
    ok: true,
    remainingCredits: credits.balance,
    cost
  };
}

/**
 * 크레딧 차감 (leveltest.js 호환)
 */
export async function deductCredits(academyId, amount, toolKey, userId) {
  return deductAICredits(academyId, amount);
}
