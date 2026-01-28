/**
 * 출결 라우트
 */
export default function attendanceRoutes(app, loadHandler) {
  app.all('/api/academy/attendance/tag', async (req, res) => {
    const handler = await loadHandler('./api/academy/attendance/tag.js');
    await handler(req, res);
  });

  app.all('/api/academy/attendance/sheet', async (req, res) => {
    const handler = await loadHandler('./api/academy/attendance/sheet.js');
    await handler(req, res);
  });

  app.all('/api/academy/attendance/makeup', async (req, res) => {
    const handler = await loadHandler('./api/academy/attendance/makeup.js');
    await handler(req, res);
  });

  app.all('/api/academy/attendance/stats', async (req, res) => {
    const handler = await loadHandler('./api/academy/attendance/stats.js');
    await handler(req, res);
  });
}
