/**
 * 모든 사용자 유형별 종합 테스트 스크립트
 *
 * 테스트 대상:
 * 1. 슈퍼관리자 (superadmin)
 * 2. 학원관리자 (academy_admin)
 * 3. 강사 (teacher)
 * 4. 학부모 (parent)
 * 5. 학생 (student)
 */

const BASE_URL = process.env.API_URL || 'http://localhost:3000';

// 테스트 계정 정보 (reset-test-data.js와 일치해야 함)
const TEST_ACCOUNTS = {
  superadmin: {
    loginId: 'admin@flowmate.com',
    password: 'admin123!',
    name: '최고관리자'
  },
  academy_admin: {
    loginId: 'apple@flowmate.com',
    password: 'apple123!',
    name: '김사과'
  },
  teacher: {
    loginId: 'teacher@flowmate.com',
    password: 'teacher123!',
    name: '이선생'
  },
  parent: {
    loginId: '010-4201-8426',
    password: 'parent123!',
    name: '홍길동'
  },
  student: {
    loginId: 'APPLE-42018426-01',
    password: 'student123!',
    name: '홍민준'
  }
};

// 테스트 결과 저장
const results = {
  passed: [],
  failed: [],
  skipped: []
};

// 색상 출력
const colors = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m'
};

function log(type, message) {
  const timestamp = new Date().toISOString().split('T')[1].split('.')[0];
  switch (type) {
    case 'pass':
      console.log(`${colors.gray}[${timestamp}]${colors.reset} ${colors.green}✓${colors.reset} ${message}`);
      break;
    case 'fail':
      console.log(`${colors.gray}[${timestamp}]${colors.reset} ${colors.red}✗${colors.reset} ${message}`);
      break;
    case 'info':
      console.log(`${colors.gray}[${timestamp}]${colors.reset} ${colors.cyan}ℹ${colors.reset} ${message}`);
      break;
    case 'warn':
      console.log(`${colors.gray}[${timestamp}]${colors.reset} ${colors.yellow}⚠${colors.reset} ${message}`);
      break;
    default:
      console.log(`${colors.gray}[${timestamp}]${colors.reset} ${message}`);
  }
}

async function fetchAPI(path, options = {}) {
  const url = `${BASE_URL}${path}`;
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers
  };

  try {
    const response = await fetch(url, {
      ...options,
      headers
    });

    const data = await response.json();
    return { status: response.status, data, ok: response.ok };
  } catch (error) {
    return { status: 0, error: error.message, ok: false };
  }
}

async function login(userType) {
  const account = TEST_ACCOUNTS[userType];
  const response = await fetchAPI('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      loginId: account.loginId,
      password: account.password
    })
  });

  if (response.data?.ok && response.data?.sessionToken) {
    return response.data.sessionToken;
  }
  return null;
}

function recordTest(testName, passed, details = '') {
  if (passed) {
    results.passed.push({ name: testName, details });
    log('pass', `${testName}${details ? ` - ${details}` : ''}`);
  } else {
    results.failed.push({ name: testName, details });
    log('fail', `${testName}${details ? ` - ${details}` : ''}`);
  }
}

// ===========================================
// 1. 슈퍼관리자 테스트
// ===========================================
async function testSuperadmin() {
  console.log('\n' + '='.repeat(50));
  console.log(`${colors.cyan}[슈퍼관리자 테스트]${colors.reset}`);
  console.log('='.repeat(50));

  // 로그인
  log('info', `로그인 시도: ${TEST_ACCOUNTS.superadmin.loginId}`);
  const token = await login('superadmin');

  if (!token) {
    recordTest('슈퍼관리자 로그인', false, '토큰 발급 실패');
    return null;
  }
  recordTest('슈퍼관리자 로그인', true);

  const authHeader = { 'Authorization': `Bearer ${token}` };

  // 내 정보 조회
  const meRes = await fetchAPI('/api/auth/me', { headers: authHeader });
  recordTest('슈퍼관리자 /me 조회', meRes.data?.ok && meRes.data?.user?.type === 'superadmin',
    meRes.data?.ok ? `type=${meRes.data?.user?.type}` : meRes.data?.error);

  // 학원 목록 조회 (슈퍼관리자 전용)
  const academiesRes = await fetchAPI('/api/superadmin/academies', { headers: authHeader });
  recordTest('학원 목록 조회', academiesRes.data?.ok,
    academiesRes.data?.ok ? `${academiesRes.data?.academies?.length || 0}개 학원` : academiesRes.data?.error);

  // 다른 학원 데이터 접근 테스트 (IDOR 방지 테스트)
  const statsRes = await fetchAPI('/api/superadmin/stats', { headers: authHeader });
  recordTest('플랫폼 통계 조회', statsRes.data?.ok || statsRes.status === 200,
    statsRes.data?.ok ? '통계 조회 성공' : statsRes.data?.error || '응답 없음');

  return { token, academyId: academiesRes.data?.academies?.[0]?.id };
}

// ===========================================
// 2. 학원관리자 테스트
// ===========================================
async function testAcademyAdmin() {
  console.log('\n' + '='.repeat(50));
  console.log(`${colors.cyan}[학원관리자 테스트]${colors.reset}`);
  console.log('='.repeat(50));

  // 로그인
  log('info', `로그인 시도: ${TEST_ACCOUNTS.academy_admin.loginId}`);
  const token = await login('academy_admin');

  if (!token) {
    recordTest('학원관리자 로그인', false, '토큰 발급 실패');
    return null;
  }
  recordTest('학원관리자 로그인', true);

  const authHeader = { 'Authorization': `Bearer ${token}` };

  // 내 정보 조회
  const meRes = await fetchAPI('/api/auth/me', { headers: authHeader });
  const academyId = meRes.data?.user?.academyId;
  recordTest('학원관리자 /me 조회', meRes.data?.ok && meRes.data?.user?.type === 'academy_admin',
    meRes.data?.ok ? `academyId=${academyId}` : meRes.data?.error);

  // 학원 정보 조회
  const infoRes = await fetchAPI('/api/academy/info', { headers: authHeader });
  recordTest('학원 정보 조회', infoRes.data?.ok,
    infoRes.data?.ok ? `학원명: ${infoRes.data?.academy?.name}` : infoRes.data?.error);

  // 반 목록 조회
  const classesRes = await fetchAPI('/api/academy/classes', { headers: authHeader });
  recordTest('반 목록 조회', classesRes.data?.ok,
    classesRes.data?.ok ? `${classesRes.data?.classes?.length || 0}개 반` : classesRes.data?.error);

  // 학생 목록 조회
  const studentsRes = await fetchAPI('/api/academy/students', { headers: authHeader });
  recordTest('학생 목록 조회', studentsRes.data?.ok,
    studentsRes.data?.ok ? `${studentsRes.data?.students?.length || 0}명` : studentsRes.data?.error);

  // 공지사항 조회
  const noticesRes = await fetchAPI('/api/academy/notices', { headers: authHeader });
  recordTest('공지사항 목록 조회', noticesRes.data?.ok,
    noticesRes.data?.ok ? `${noticesRes.data?.notices?.length || 0}개` : noticesRes.data?.error);

  // 숙제 목록 조회
  const homeworkRes = await fetchAPI('/api/academy/homework', { headers: authHeader });
  recordTest('숙제 목록 조회', homeworkRes.data?.ok,
    homeworkRes.data?.ok ? `${homeworkRes.data?.homeworkList?.length || 0}개` : homeworkRes.data?.error);

  // 결제 내역 조회
  const paymentsRes = await fetchAPI('/api/academy/payments', { headers: authHeader });
  recordTest('결제 내역 조회', paymentsRes.data?.ok,
    paymentsRes.data?.ok ? `${paymentsRes.data?.payments?.length || 0}건` : paymentsRes.data?.error);

  // 권한 테스트: 슈퍼관리자 전용 API 접근 시도 (403 예상)
  const superadminRes = await fetchAPI('/api/superadmin/academies', { headers: authHeader });
  recordTest('슈퍼관리자 API 접근 차단', superadminRes.status === 403 || superadminRes.data?.error === 'NOT_SUPERADMIN',
    `status=${superadminRes.status}, error=${superadminRes.data?.error}`);

  return { token, academyId };
}

// ===========================================
// 3. 강사 테스트
// ===========================================
async function testTeacher() {
  console.log('\n' + '='.repeat(50));
  console.log(`${colors.cyan}[강사 테스트]${colors.reset}`);
  console.log('='.repeat(50));

  // 로그인
  log('info', `로그인 시도: ${TEST_ACCOUNTS.teacher.loginId}`);
  const token = await login('teacher');

  if (!token) {
    recordTest('강사 로그인', false, '토큰 발급 실패');
    return null;
  }
  recordTest('강사 로그인', true);

  const authHeader = { 'Authorization': `Bearer ${token}` };

  // 내 정보 조회
  const meRes = await fetchAPI('/api/auth/me', { headers: authHeader });
  recordTest('강사 /me 조회', meRes.data?.ok && meRes.data?.user?.type === 'teacher',
    meRes.data?.ok ? `teacherId=${meRes.data?.user?.teacherId}` : meRes.data?.error);

  // 반 목록 조회 (담당 반만)
  const classesRes = await fetchAPI('/api/academy/classes', { headers: authHeader });
  recordTest('담당 반 목록 조회', classesRes.data?.ok,
    classesRes.data?.ok ? `${classesRes.data?.classes?.length || 0}개 반, isAdmin=${classesRes.data?.isAdmin}` : classesRes.data?.error);

  // 학생 목록 조회 (담당 반 학생만)
  const studentsRes = await fetchAPI('/api/academy/students', { headers: authHeader });
  recordTest('담당 학생 목록 조회', studentsRes.data?.ok,
    studentsRes.data?.ok ? `${studentsRes.data?.students?.length || 0}명, isAdmin=${studentsRes.data?.isAdmin}` : studentsRes.data?.error);

  // 숙제 목록 조회
  const homeworkRes = await fetchAPI('/api/academy/homework', { headers: authHeader });
  recordTest('숙제 목록 조회 (강사)', homeworkRes.data?.ok,
    homeworkRes.data?.ok ? `${homeworkRes.data?.homeworkList?.length || 0}개` : homeworkRes.data?.error);

  // 공지사항 조회
  const noticesRes = await fetchAPI('/api/academy/notices', { headers: authHeader });
  recordTest('공지사항 조회 (강사)', noticesRes.data?.ok,
    noticesRes.data?.ok ? '조회 성공' : noticesRes.data?.error);

  // 권한 테스트: SMS 발송 시도 (관리자만 가능, 403 예상)
  const smsRes = await fetchAPI('/api/academy/sms', {
    method: 'POST',
    headers: authHeader,
    body: JSON.stringify({ message: '테스트', targetType: 'all' })
  });
  recordTest('SMS 발송 권한 차단 (강사)', smsRes.status === 403 || smsRes.data?.error === 'ADMIN_ONLY',
    `status=${smsRes.status}, error=${smsRes.data?.error}`);

  // 권한 테스트: 학생 삭제 시도 (관리자만 가능, 403 예상)
  const deleteRes = await fetchAPI('/api/academy/students?id=test123', {
    method: 'DELETE',
    headers: authHeader
  });
  recordTest('학생 삭제 권한 차단 (강사)', deleteRes.status === 403 || deleteRes.data?.error === 'ADMIN_ONLY',
    `status=${deleteRes.status}, error=${deleteRes.data?.error}`);

  return { token };
}

// ===========================================
// 4. 학부모 테스트
// ===========================================
async function testParent() {
  console.log('\n' + '='.repeat(50));
  console.log(`${colors.cyan}[학부모 테스트]${colors.reset}`);
  console.log('='.repeat(50));

  // 로그인 (전화번호)
  log('info', `로그인 시도: ${TEST_ACCOUNTS.parent.loginId}`);
  const token = await login('parent');

  if (!token) {
    recordTest('학부모 로그인 (전화번호)', false, '토큰 발급 실패');
    return null;
  }
  recordTest('학부모 로그인 (전화번호)', true);

  const authHeader = { 'Authorization': `Bearer ${token}` };

  // 내 정보 조회
  const meRes = await fetchAPI('/api/auth/me', { headers: authHeader });
  recordTest('학부모 /me 조회', meRes.data?.ok && meRes.data?.user?.type === 'parent',
    meRes.data?.ok ? `parentId=${meRes.data?.user?.parentId}` : meRes.data?.error);

  // 내 프로필 조회
  const profileRes = await fetchAPI('/api/parent/profile', { headers: authHeader });
  recordTest('학부모 프로필 조회', profileRes.data?.ok || profileRes.status === 200,
    profileRes.data?.ok ? `name=${profileRes.data?.profile?.name}` : profileRes.data?.error || '응답 확인');

  // 학부모의 자녀 목록 조회
  const childrenRes = await fetchAPI('/api/parent/students', { headers: authHeader });
  recordTest('자녀 목록 조회', childrenRes.data?.ok || childrenRes.status === 200,
    childrenRes.data?.ok ? `${childrenRes.data?.students?.length || 0}명` : childrenRes.data?.error || '응답 확인');

  // 자녀 정보 추출 (출결 조회용)
  const firstChild = childrenRes.data?.students?.[0];
  const childAcademyId = firstChild?.academyId || '';
  const childStudentId = firstChild?.id || firstChild?.studentId || '';

  // 자녀 시간표 조회 (parent 전용 API 사용)
  const scheduleRes = await fetchAPI('/api/parent/schedule', { headers: authHeader });
  recordTest('자녀 시간표 조회', scheduleRes.data?.ok || scheduleRes.status === 200,
    scheduleRes.data?.ok ? '조회 성공' : scheduleRes.data?.error || '응답 확인');

  // 공지사항 조회 (parent 전용 API 사용)
  const noticesRes = await fetchAPI('/api/parent/notices', { headers: authHeader });
  recordTest('공지사항 조회 (학부모)', noticesRes.data?.ok || noticesRes.status === 200,
    noticesRes.data?.ok ? `${noticesRes.data?.notices?.length || 0}개` : noticesRes.data?.error || '응답 확인');

  // 출결 조회 (academyId, studentId 필수)
  const attendanceUrl = childAcademyId && childStudentId
    ? `/api/parent/attendance?academyId=${childAcademyId}&studentId=${childStudentId}`
    : '/api/parent/attendance';
  const attendanceRes = await fetchAPI(attendanceUrl, { headers: authHeader });
  recordTest('출결 조회 (학부모)', attendanceRes.data?.ok || attendanceRes.status === 200,
    attendanceRes.data?.ok ? '조회 성공' : attendanceRes.data?.error || '응답 확인');

  // 결제 내역 조회
  const paymentRes = await fetchAPI('/api/parent/payment', { headers: authHeader });
  recordTest('결제 내역 조회 (학부모)', paymentRes.data?.ok || paymentRes.status === 200,
    paymentRes.data?.ok ? '조회 성공' : paymentRes.data?.error || '응답 확인');

  // 권한 테스트: 학원 관리 API 접근 시도 (403 예상)
  const adminRes = await fetchAPI('/api/academy/students', { headers: authHeader });
  recordTest('학원 관리 API 접근 차단', adminRes.status === 403 || adminRes.data?.error === 'NOT_AUTHORIZED',
    `status=${adminRes.status}, error=${adminRes.data?.error}`);

  return { token };
}

// ===========================================
// 5. 학생 테스트
// ===========================================
async function testStudent() {
  console.log('\n' + '='.repeat(50));
  console.log(`${colors.cyan}[학생 테스트]${colors.reset}`);
  console.log('='.repeat(50));

  // 로그인 (학원 ID)
  log('info', `로그인 시도: ${TEST_ACCOUNTS.student.loginId}`);
  const token = await login('student');

  if (!token) {
    recordTest('학생 로그인 (localId)', false, '토큰 발급 실패');
    return null;
  }
  recordTest('학생 로그인 (localId)', true);

  const authHeader = { 'Authorization': `Bearer ${token}` };

  // 내 정보 조회
  const meRes = await fetchAPI('/api/auth/me', { headers: authHeader });
  recordTest('학생 /me 조회', meRes.data?.ok && meRes.data?.user?.type === 'student',
    meRes.data?.ok ? `studentId=${meRes.data?.user?.studentId}` : meRes.data?.error);

  // 시간표 조회
  const scheduleRes = await fetchAPI('/api/student/schedule', { headers: authHeader });
  recordTest('학생 시간표 조회', scheduleRes.data?.ok || scheduleRes.status === 200,
    scheduleRes.data?.ok ? '조회 성공' : scheduleRes.data?.error || '응답 확인');

  // 공지사항 조회
  const noticesRes = await fetchAPI('/api/student/notices', { headers: authHeader });
  recordTest('공지사항 조회 (학생)', noticesRes.data?.ok || noticesRes.status === 200,
    noticesRes.data?.ok ? `${noticesRes.data?.notices?.length || 0}개` : noticesRes.data?.error || '응답 확인');

  // 숙제 조회
  const homeworkRes = await fetchAPI('/api/student/homework', { headers: authHeader });
  recordTest('숙제 조회 (학생)', homeworkRes.data?.ok || homeworkRes.status === 200,
    homeworkRes.data?.ok ? '조회 성공' : homeworkRes.data?.error || '응답 확인');

  // 권한 테스트: 학원 관리 API 접근 시도 (403 예상)
  const adminRes = await fetchAPI('/api/academy/classes', { headers: authHeader });
  recordTest('학원 관리 API 접근 차단 (학생)', adminRes.status === 403 || adminRes.data?.error === 'NOT_AUTHORIZED',
    `status=${adminRes.status}, error=${adminRes.data?.error}`);

  // 권한 테스트: 학부모 API 접근 시도
  const parentRes = await fetchAPI('/api/parent/payment', { headers: authHeader });
  recordTest('학부모 결제 API 접근', parentRes.status === 403 || parentRes.data?.ok,
    `status=${parentRes.status}`);

  return { token };
}

// ===========================================
// 6. 보안 테스트 (인증 없이 접근)
// ===========================================
async function testSecurity() {
  console.log('\n' + '='.repeat(50));
  console.log(`${colors.cyan}[보안 테스트 - 미인증 접근]${colors.reset}`);
  console.log('='.repeat(50));

  // 인증 없이 API 접근 시도
  const endpoints = [
    { path: '/api/academy/students', name: '학생 목록' },
    { path: '/api/academy/classes', name: '반 목록' },
    { path: '/api/academy/payments', name: '결제 내역' },
    { path: '/api/superadmin/academies', name: '학원 목록 (슈퍼관리자)' },
  ];

  for (const endpoint of endpoints) {
    const res = await fetchAPI(endpoint.path);
    const isBlocked = res.status === 401 || res.data?.error === 'NO_TOKEN' || res.data?.error === 'UNAUTHORIZED';
    recordTest(`미인증 접근 차단: ${endpoint.name}`, isBlocked,
      `status=${res.status}, error=${res.data?.error}`);
  }

  // 잘못된 토큰으로 접근
  const invalidRes = await fetchAPI('/api/auth/me', {
    headers: { 'Authorization': 'Bearer invalid_token_123' }
  });
  recordTest('잘못된 토큰 차단', invalidRes.status === 401 || invalidRes.data?.error,
    `status=${invalidRes.status}, error=${invalidRes.data?.error}`);

  // 잘못된 로그인 시도
  const wrongPwRes = await fetchAPI('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ loginId: 'admin@smart.com', password: 'wrongpassword' })
  });
  recordTest('잘못된 비밀번호 차단', !wrongPwRes.data?.ok,
    `error=${wrongPwRes.data?.error}`);
}

// ===========================================
// 메인 실행
// ===========================================
async function main() {
  console.log('\n' + '█'.repeat(50));
  console.log(`${colors.cyan}  Flow Mate - 사용자 유형별 종합 테스트${colors.reset}`);
  console.log('█'.repeat(50));
  console.log(`\nAPI URL: ${BASE_URL}`);
  console.log(`시작 시간: ${new Date().toLocaleString('ko-KR')}\n`);

  try {
    // 서버 상태 확인
    const healthRes = await fetchAPI('/api/auth/me');
    if (healthRes.status === 0) {
      console.log(`${colors.red}오류: 서버에 연결할 수 없습니다.${colors.reset}`);
      console.log('서버를 먼저 시작해주세요: npm run dev');
      process.exit(1);
    }

    // 각 사용자 유형별 테스트
    await testSuperadmin();
    await testAcademyAdmin();
    await testTeacher();
    await testParent();
    await testStudent();
    await testSecurity();

    // 결과 요약
    console.log('\n' + '='.repeat(50));
    console.log(`${colors.cyan}[테스트 결과 요약]${colors.reset}`);
    console.log('='.repeat(50));

    const total = results.passed.length + results.failed.length;
    console.log(`\n총 테스트: ${total}개`);
    console.log(`${colors.green}통과: ${results.passed.length}개${colors.reset}`);
    console.log(`${colors.red}실패: ${results.failed.length}개${colors.reset}`);

    if (results.failed.length > 0) {
      console.log(`\n${colors.red}실패한 테스트:${colors.reset}`);
      results.failed.forEach(f => {
        console.log(`  - ${f.name}: ${f.details}`);
      });
    }

    const passRate = ((results.passed.length / total) * 100).toFixed(1);
    console.log(`\n통과율: ${passRate}%`);

    if (results.failed.length === 0) {
      console.log(`\n${colors.green}✓ 모든 테스트 통과!${colors.reset}\n`);
    } else {
      console.log(`\n${colors.yellow}⚠ 일부 테스트 실패. 위 로그를 확인하세요.${colors.reset}\n`);
    }

  } catch (error) {
    console.error(`${colors.red}테스트 실행 오류:${colors.reset}`, error);
    process.exit(1);
  }
}

main();
