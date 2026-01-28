/**
 * 대시보드 위젯 설정 API
 * GET /api/academy/dashboard-settings - 현재 설정 조회
 * PUT /api/academy/dashboard-settings - 설정 저장
 *
 * 사용자별 대시보드 위젯 구성 커스터마이징
 */
import { db, collections, FieldValue, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken } from '../_core/auth.js';
import { logError, logInfo } from '../_core/logger.js';

// 사용 가능한 위젯 정의
const AVAILABLE_WIDGETS = {
  // 관리자용 위젯
  admin: [
    {
      id: 'student_count',
      name: '재원생 현황',
      description: '전체/신규/퇴원 학생 수',
      size: 'small',
      defaultEnabled: true,
    },
    {
      id: 'attendance_today',
      name: '오늘 출결',
      description: '오늘의 출석/지각/결석 현황',
      size: 'medium',
      defaultEnabled: true,
    },
    {
      id: 'attendance_rate',
      name: '출석률 추이',
      description: '주간/월간 출석률 그래프',
      size: 'large',
      defaultEnabled: true,
    },
    {
      id: 'payment_status',
      name: '수납 현황',
      description: '이번 달 수납률 및 미납 목록',
      size: 'medium',
      defaultEnabled: true,
    },
    {
      id: 'revenue_chart',
      name: '매출 차트',
      description: '월별 매출 추이 그래프',
      size: 'large',
      defaultEnabled: false,
    },
    {
      id: 'class_performance',
      name: '반별 성과',
      description: '반별 출석률/숙제제출률 비교',
      size: 'large',
      defaultEnabled: false,
    },
    {
      id: 'homework_status',
      name: '숙제 현황',
      description: '미제출 숙제 알림',
      size: 'small',
      defaultEnabled: true,
    },
    {
      id: 'upcoming_events',
      name: '다가오는 일정',
      description: '이번 주 일정 미리보기',
      size: 'medium',
      defaultEnabled: true,
    },
    {
      id: 'recent_notices',
      name: '최근 공지',
      description: '최근 등록된 공지사항',
      size: 'medium',
      defaultEnabled: false,
    },
    {
      id: 'ai_credits',
      name: 'AI 크레딧',
      description: '남은 AI 크레딧 현황',
      size: 'small',
      defaultEnabled: true,
    },
    {
      id: 'quick_actions',
      name: '빠른 작업',
      description: '자주 사용하는 기능 바로가기',
      size: 'medium',
      defaultEnabled: true,
    },
  ],
  // 강사용 위젯
  teacher: [
    {
      id: 'my_classes_today',
      name: '오늘 내 수업',
      description: '오늘 담당 수업 목록',
      size: 'medium',
      defaultEnabled: true,
    },
    {
      id: 'attendance_today',
      name: '출결 현황',
      description: '담당 반 오늘 출결',
      size: 'medium',
      defaultEnabled: true,
    },
    {
      id: 'homework_pending',
      name: '미확인 숙제',
      description: '확인 필요한 숙제 제출',
      size: 'small',
      defaultEnabled: true,
    },
    {
      id: 'student_list',
      name: '학생 목록',
      description: '담당 반 학생 빠른 보기',
      size: 'large',
      defaultEnabled: false,
    },
    {
      id: 'upcoming_events',
      name: '다가오는 일정',
      description: '이번 주 일정',
      size: 'medium',
      defaultEnabled: true,
    },
  ],
  // 학부모용 위젯
  parent: [
    {
      id: 'child_attendance',
      name: '자녀 출결',
      description: '이번 달 출결 현황',
      size: 'medium',
      defaultEnabled: true,
    },
    {
      id: 'homework_status',
      name: '숙제 현황',
      description: '제출/미제출 숙제',
      size: 'medium',
      defaultEnabled: true,
    },
    {
      id: 'payment_status',
      name: '수납 현황',
      description: '결제 대기/완료 내역',
      size: 'small',
      defaultEnabled: true,
    },
    {
      id: 'schedule',
      name: '수업 시간표',
      description: '자녀 주간 시간표',
      size: 'large',
      defaultEnabled: true,
    },
    {
      id: 'recent_notices',
      name: '최근 공지',
      description: '학원 공지사항',
      size: 'medium',
      defaultEnabled: true,
    },
  ],
  // 학생용 위젯
  student: [
    {
      id: 'my_attendance',
      name: '내 출결',
      description: '이번 달 출결 현황',
      size: 'medium',
      defaultEnabled: true,
    },
    {
      id: 'homework_todo',
      name: '할 일',
      description: '제출할 숙제 목록',
      size: 'medium',
      defaultEnabled: true,
    },
    {
      id: 'schedule',
      name: '시간표',
      description: '주간 수업 시간표',
      size: 'large',
      defaultEnabled: true,
    },
    {
      id: 'recent_notices',
      name: '공지사항',
      description: '최근 공지',
      size: 'medium',
      defaultEnabled: true,
    },
  ],
};

// 기본 레이아웃
const DEFAULT_LAYOUTS = {
  admin: [
    { widgetId: 'student_count', position: { x: 0, y: 0 } },
    { widgetId: 'attendance_today', position: { x: 1, y: 0 } },
    { widgetId: 'payment_status', position: { x: 2, y: 0 } },
    { widgetId: 'attendance_rate', position: { x: 0, y: 1 } },
    { widgetId: 'homework_status', position: { x: 0, y: 2 } },
    { widgetId: 'upcoming_events', position: { x: 1, y: 2 } },
    { widgetId: 'ai_credits', position: { x: 2, y: 2 } },
    { widgetId: 'quick_actions', position: { x: 0, y: 3 } },
  ],
  teacher: [
    { widgetId: 'my_classes_today', position: { x: 0, y: 0 } },
    { widgetId: 'attendance_today', position: { x: 1, y: 0 } },
    { widgetId: 'homework_pending', position: { x: 0, y: 1 } },
    { widgetId: 'upcoming_events', position: { x: 1, y: 1 } },
  ],
  parent: [
    { widgetId: 'child_attendance', position: { x: 0, y: 0 } },
    { widgetId: 'homework_status', position: { x: 1, y: 0 } },
    { widgetId: 'payment_status', position: { x: 2, y: 0 } },
    { widgetId: 'schedule', position: { x: 0, y: 1 } },
    { widgetId: 'recent_notices', position: { x: 0, y: 2 } },
  ],
  student: [
    { widgetId: 'my_attendance', position: { x: 0, y: 0 } },
    { widgetId: 'homework_todo', position: { x: 1, y: 0 } },
    { widgetId: 'schedule', position: { x: 0, y: 1 } },
    { widgetId: 'recent_notices', position: { x: 0, y: 2 } },
  ],
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!['GET', 'PUT'].includes(req.method)) {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  if (!isFirebaseInitialized()) {
    return res.status(500).json({ ok: false, error: 'SERVER_CONFIG_ERROR' });
  }

  // 인증 확인
  const auth = await verifyToken(req);
  if (!auth.ok) {
    return res.status(401).json({ ok: false, error: 'UNAUTHORIZED' });
  }

  const user = auth.user;
  const userId = user.id;

  try {
    if (req.method === 'GET') {
      return handleGet(req, res, userId, user.type);
    } else {
      return handlePut(req, res, userId, user.type);
    }
  } catch (error) {
    logError('Dashboard settings error', error);
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}

/**
 * 대시보드 설정 조회
 */
async function handleGet(req, res, userId, userType) {
  // 사용자 역할에 따른 위젯 목록
  let roleKey = 'admin';
  if (userType === 'teacher') roleKey = 'teacher';
  else if (userType === 'parent') roleKey = 'parent';
  else if (userType === 'student') roleKey = 'student';
  else if (['superadmin', 'academy_admin'].includes(userType)) roleKey = 'admin';

  const availableWidgets = AVAILABLE_WIDGETS[roleKey] || AVAILABLE_WIDGETS.admin;
  const defaultLayout = DEFAULT_LAYOUTS[roleKey] || DEFAULT_LAYOUTS.admin;

  // 저장된 설정 조회
  const settingsDoc = await db.collection('dashboard_settings').doc(userId).get();

  if (settingsDoc.exists) {
    const savedSettings = settingsDoc.data();
    return res.status(200).json({
      ok: true,
      availableWidgets,
      settings: {
        enabledWidgets: savedSettings.enabledWidgets || defaultLayout.map(l => l.widgetId),
        layout: savedSettings.layout || defaultLayout,
        theme: savedSettings.theme || 'default',
        refreshInterval: savedSettings.refreshInterval || 60, // 초 단위
      },
    });
  }

  // 기본 설정 반환
  return res.status(200).json({
    ok: true,
    availableWidgets,
    settings: {
      enabledWidgets: defaultLayout.map(l => l.widgetId),
      layout: defaultLayout,
      theme: 'default',
      refreshInterval: 60,
    },
  });
}

/**
 * 대시보드 설정 저장
 */
async function handlePut(req, res, userId, userType) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  const { enabledWidgets, layout, theme, refreshInterval } = body;

  // 사용자 역할에 따른 유효한 위젯 확인
  let roleKey = 'admin';
  if (userType === 'teacher') roleKey = 'teacher';
  else if (userType === 'parent') roleKey = 'parent';
  else if (userType === 'student') roleKey = 'student';

  const validWidgetIds = (AVAILABLE_WIDGETS[roleKey] || []).map(w => w.id);

  // 유효한 위젯만 필터링
  const validEnabledWidgets = enabledWidgets
    ? enabledWidgets.filter(id => validWidgetIds.includes(id))
    : undefined;

  const validLayout = layout
    ? layout.filter(l => validWidgetIds.includes(l.widgetId))
    : undefined;

  const settingsData = {
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (validEnabledWidgets) {
    settingsData.enabledWidgets = validEnabledWidgets;
  }

  if (validLayout) {
    settingsData.layout = validLayout;
  }

  if (theme) {
    const validThemes = ['default', 'dark', 'compact', 'comfortable'];
    if (validThemes.includes(theme)) {
      settingsData.theme = theme;
    }
  }

  if (refreshInterval) {
    // 최소 30초, 최대 300초
    settingsData.refreshInterval = Math.min(300, Math.max(30, parseInt(refreshInterval)));
  }

  await db.collection('dashboard_settings').doc(userId).set(settingsData, { merge: true });

  logInfo('Dashboard settings updated', { userId });

  return res.status(200).json({
    ok: true,
    message: '대시보드 설정이 저장되었습니다',
  });
}

/**
 * 대시보드 설정 초기화 (기본값으로)
 */
export async function resetDashboardSettings(userId, userType) {
  let roleKey = 'admin';
  if (userType === 'teacher') roleKey = 'teacher';
  else if (userType === 'parent') roleKey = 'parent';
  else if (userType === 'student') roleKey = 'student';

  const defaultLayout = DEFAULT_LAYOUTS[roleKey] || DEFAULT_LAYOUTS.admin;

  await db.collection('dashboard_settings').doc(userId).set({
    enabledWidgets: defaultLayout.map(l => l.widgetId),
    layout: defaultLayout,
    theme: 'default',
    refreshInterval: 60,
    updatedAt: FieldValue.serverTimestamp(),
  });

  return true;
}
