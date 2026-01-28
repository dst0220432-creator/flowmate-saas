/**
 * 슈퍼관리자 - 환경 설정 API
 * /api/superadmin/environment
 *
 * GET: 현재 환경 설정 조회
 * POST: 환경 설정 변경 (테스트/프로덕션 모드)
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { verifyToken, UserType, hashPassword, generateTempPassword } from '../_core/auth.js';
import { logError } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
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
    // GET: 현재 환경 설정 조회
    if (req.method === 'GET') {
      const settingsDoc = await collections.settings().doc('environment').get();
      const settings = settingsDoc.exists ? settingsDoc.data() : {
        mode: 'production',
        testDataLoaded: false,
        lastTestDataReset: null,
      };

      // 테스트 계정 목록
      const testAccounts = [
        { role: '슈퍼관리자', loginId: 'super@flowmate.com', password: '1234' },
        { role: '학원관리자', loginId: 'admin@smart.com', password: '1234' },
        { role: '선생님', loginId: 'teacher1@smart.com', password: '1234' },
        { role: '학부모', loginId: '010-2345-6789', password: '1234' },
        { role: '학생', loginId: 'SMART-23456789-01', password: '1234' },
      ];

      return res.status(200).json({
        ok: true,
        environment: {
          mode: settings.mode,
          testDataLoaded: settings.testDataLoaded,
          lastTestDataReset: settings.lastTestDataReset?.toDate?.()?.toISOString() || null,
        },
        testAccounts: settings.mode === 'test' ? testAccounts : [],
      });
    }

    // POST: 환경 설정 변경
    if (req.method === 'POST') {
      const { action, mode } = req.body;

      // 모드 변경
      if (action === 'setMode') {
        if (!['test', 'production'].includes(mode)) {
          return res.status(400).json({
            ok: false,
            error: 'INVALID_MODE',
            message: '유효하지 않은 모드입니다',
          });
        }

        await collections.settings().doc('environment').set({
          mode,
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });

        return res.status(200).json({
          ok: true,
          message: `환경이 ${mode === 'test' ? '테스트' : '프로덕션'} 모드로 변경되었습니다`,
          mode,
        });
      }

      // 테스트 데이터 초기화
      if (action === 'resetTestData') {
        // 테스트 학원 데이터 초기화 (기존 시드 데이터 스크립트와 동일)
        const result = await resetTestData();

        await collections.settings().doc('environment').set({
          mode: 'test',
          testDataLoaded: true,
          lastTestDataReset: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });

        return res.status(200).json({
          ok: true,
          message: '테스트 데이터가 초기화되었습니다',
          result,
        });
      }

      // 테스트 데이터 삭제
      if (action === 'clearTestData') {
        const result = await clearTestData();

        await collections.settings().doc('environment').set({
          mode: 'production',
          testDataLoaded: false,
          lastTestDataReset: null,
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });

        return res.status(200).json({
          ok: true,
          message: '테스트 데이터가 삭제되었습니다',
          result,
        });
      }

      return res.status(400).json({
        ok: false,
        error: 'INVALID_ACTION',
        message: '유효하지 않은 액션입니다',
      });
    }

    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  } catch (error) {
    logError('Environment API error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * 테스트 데이터 초기화
 */
async function resetTestData() {
  const batch = db.batch();
  const results = {
    academies: 0,
    staff: 0,
    students: 0,
    parents: 0,
    classes: 0,
  };

  // 1. 테스트 학원 생성
  const academyId = 'test-academy-smart';
  const academyRef = collections.academies().doc(academyId);
  batch.set(academyRef, {
    name: '스마트영어학원',
    code: 'SMART',
    phone: '02-1234-5678',
    address: '서울시 강남구 테헤란로 123',
    subscription: {
      plan: 'premium',
      maxStudents: 100,
      expiresAt: new Date('2025-12-31'),
      credits: 1000,
    },
    branding: {
      primaryColor: '#667eea',
      logo: null,
    },
    settings: {
      attendanceSmsEnabled: true,
      autoGraduationEnabled: false,
    },
    status: 'active',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  results.academies++;

  // 2. 테스트 반 생성
  const classes = [
    { id: 'class-elementary', name: '초등 기초반', days: ['mon', 'wed', 'fri'], startTime: '15:00', endTime: '16:30' },
    { id: 'class-middle', name: '중등 심화반', days: ['tue', 'thu'], startTime: '17:00', endTime: '19:00' },
    { id: 'class-high', name: '고등 수능반', days: ['mon', 'wed', 'fri'], startTime: '19:00', endTime: '21:00' },
    { id: 'class-adult', name: '성인 회화반', days: ['sat'], startTime: '10:00', endTime: '12:00' },
  ];

  for (const cls of classes) {
    const classRef = collections.classes(academyId).doc(cls.id);
    batch.set(classRef, {
      name: cls.name,
      days: cls.days,
      startTime: cls.startTime,
      endTime: cls.endTime,
      tuitionFee: 250000,
      teacherId: null,
      holidays: [],
      isActive: true,
      createdAt: FieldValue.serverTimestamp(),
    });
    results.classes++;
  }

  await batch.commit();

  return results;
}

/**
 * 테스트 데이터 삭제
 */
async function clearTestData() {
  const results = {
    deleted: 0,
  };

  // 테스트 학원 관련 데이터 삭제
  const testAcademyId = 'test-academy-smart';

  // 학원 문서 삭제
  try {
    await collections.academy(testAcademyId).delete();
    results.deleted++;
  } catch (e) {
    // 이미 삭제된 경우 무시
  }

  return results;
}
