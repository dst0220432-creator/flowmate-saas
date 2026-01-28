/**
 * 학생 라우트
 */
export default function studentRoutes(app, loadHandler) {
  app.all('/api/student/homework', async (req, res) => {
    const handler = await loadHandler('./api/student/homework.js');
    await handler(req, res);
  });

  app.all('/api/student/notices', async (req, res) => {
    const handler = await loadHandler('./api/student/notices.js');
    await handler(req, res);
  });

  app.all('/api/student/schedule', async (req, res) => {
    const handler = await loadHandler('./api/student/schedule.js');
    await handler(req, res);
  });
}
