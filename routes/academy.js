/**
 * Academy 라우트
 */
export default function academyRoutes(app, loadHandler) {
  // 학원 기본 정보
  app.all('/api/academy/info', async (req, res) => {
    const handler = await loadHandler('./api/academy/info.js');
    await handler(req, res);
  });

  app.all('/api/academy/change-code', async (req, res) => {
    const handler = await loadHandler('./api/academy/change-code.js');
    await handler(req, res);
  });

  app.all('/api/academy/credits', async (req, res) => {
    const handler = await loadHandler('./api/academy/credits.js');
    await handler(req, res);
  });

  // 반/학생/스태프 관리
  app.all('/api/academy/classes', async (req, res) => {
    const handler = await loadHandler('./api/academy/classes.js');
    await handler(req, res);
  });

  app.all('/api/academy/students', async (req, res) => {
    const handler = await loadHandler('./api/academy/students.js');
    await handler(req, res);
  });

  app.all('/api/academy/staff', async (req, res) => {
    const handler = await loadHandler('./api/academy/staff.js');
    await handler(req, res);
  });

  // 공지/숙제
  app.all('/api/academy/notices', async (req, res) => {
    const handler = await loadHandler('./api/academy/notices.js');
    await handler(req, res);
  });

  app.all('/api/academy/homework', async (req, res) => {
    const handler = await loadHandler('./api/academy/homework.js');
    await handler(req, res);
  });

  app.all('/api/academy/homework-submissions', async (req, res) => {
    const handler = await loadHandler('./api/academy/homework-submissions.js');
    await handler(req, res);
  });

  // SMS/리포트
  app.all('/api/academy/sms', async (req, res) => {
    const handler = await loadHandler('./api/academy/sms.js');
    await handler(req, res);
  });

  app.all('/api/academy/reports', async (req, res) => {
    const handler = await loadHandler('./api/academy/reports.js');
    await handler(req, res);
  });

  // 결제
  app.all('/api/academy/payments', async (req, res) => {
    const handler = await loadHandler('./api/academy/payments.js');
    await handler(req, res);
  });

  // 데이터 내보내기
  app.all('/api/academy/export', async (req, res) => {
    const handler = await loadHandler('./api/academy/export.js');
    await handler(req, res);
  });

  // 분석/통계
  app.all('/api/academy/analytics', async (req, res) => {
    const handler = await loadHandler('./api/academy/analytics.js');
    await handler(req, res);
  });

  // 학습자료 관리
  app.all('/api/academy/materials', async (req, res) => {
    const handler = await loadHandler('./api/academy/materials.js');
    await handler(req, res);
  });

  // 일정 캘린더
  app.all('/api/academy/calendar', async (req, res) => {
    const handler = await loadHandler('./api/academy/calendar.js');
    await handler(req, res);
  });

  // 대시보드 설정
  app.all('/api/academy/dashboard-settings', async (req, res) => {
    const handler = await loadHandler('./api/academy/dashboard-settings.js');
    await handler(req, res);
  });

  // 공개 정보
  app.all('/api/academy/public/:code', async (req, res) => {
    req.query = { ...req.query, code: req.params.code };
    const handler = await loadHandler('./api/academy/public/[code].js');
    await handler(req, res);
  });
}
