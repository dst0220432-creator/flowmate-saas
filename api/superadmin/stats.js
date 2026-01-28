/**
 * 슈퍼관리자 - 플랫폼 통계 API
 * /api/superadmin/stats
 *
 * GET: 플랫폼 전체 통계 조회
 */
import { collections, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
import { logError } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  if (!isFirebaseInitialized()) {
    return res.status(500).json({
      ok: false,
      error: 'SERVER_CONFIG_ERROR',
      message: '서버 설정 오류입니다',
    });
  }

  // 인증 확인
  const authResult = await verifyToken(req);
  if (!authResult.ok) {
    return res.status(401).json({
      ok: false,
      error: authResult.error,
      message: '인증이 필요합니다',
    });
  }

  // 슈퍼관리자 권한 확인
  if (authResult.user.type !== UserType.SUPERADMIN) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '슈퍼관리자 권한이 필요합니다',
    });
  }

  try {
    // 학원 통계
    const academiesSnapshot = await collections.academies().get();
    const totalAcademies = academiesSnapshot.size;
    let activeAcademies = 0;
    let trialAcademies = 0;
    let totalStudents = 0;
    let totalStaff = 0;

    const academyStats = [];

    for (const academyDoc of academiesSnapshot.docs) {
      const data = academyDoc.data();
      if (data.status === 'active') activeAcademies++;
      if (data.subscription?.plan === 'trial') trialAcademies++;

      // 각 학원의 학생/스태프 수 집계
      const [enrollmentsSnap, staffSnap] = await Promise.all([
        collections.enrollments(academyDoc.id).where('status', '==', 'active').get(),
        collections.staff(academyDoc.id).where('status', '==', 'active').get(),
      ]);

      totalStudents += enrollmentsSnap.size;
      totalStaff += staffSnap.size;

      academyStats.push({
        id: academyDoc.id,
        name: data.name,
        code: data.code,
        plan: data.subscription?.plan || 'basic',
        students: enrollmentsSnap.size,
        staff: staffSnap.size,
        status: data.status,
      });
    }

    // 학부모 통계
    const parentsSnapshot = await collections.parents().get();
    const totalParents = parentsSnapshot.size;

    // 오늘 날짜 기준 통계
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    const thisMonth = todayStr.substring(0, 7);

    // 최근 7일간 생성된 학원 수
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const newAcademiesThisWeek = academiesSnapshot.docs.filter(doc => {
      const createdAt = doc.data().createdAt?.toDate?.();
      return createdAt && createdAt >= sevenDaysAgo;
    }).length;

    return res.status(200).json({
      ok: true,
      stats: {
        overview: {
          totalAcademies,
          activeAcademies,
          trialAcademies,
          totalStudents,
          totalStaff,
          totalParents,
          newAcademiesThisWeek,
        },
        subscriptions: {
          trial: trialAcademies,
          basic: academyStats.filter(a => a.plan === 'basic').length,
          premium: academyStats.filter(a => a.plan === 'premium').length,
          enterprise: academyStats.filter(a => a.plan === 'enterprise').length,
        },
        topAcademies: academyStats
          .sort((a, b) => b.students - a.students)
          .slice(0, 5),
      },
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    logError('Superadmin stats error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}
