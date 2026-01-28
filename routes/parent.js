/**
 * 학부모 라우트
 */
export default function parentRoutes(app, loadHandler) {
  app.all('/api/parent/students', async (req, res) => {
    const handler = await loadHandler('./api/parent/students.js');
    await handler(req, res);
  });

  app.all('/api/parent/attendance', async (req, res) => {
    const handler = await loadHandler('./api/parent/attendance.js');
    await handler(req, res);
  });

  app.all('/api/parent/schedule', async (req, res) => {
    const handler = await loadHandler('./api/parent/schedule.js');
    await handler(req, res);
  });

  app.all('/api/parent/notices', async (req, res) => {
    const handler = await loadHandler('./api/parent/notices.js');
    await handler(req, res);
  });

  app.all('/api/parent/payment', async (req, res) => {
    const handler = await loadHandler('./api/parent/payment.js');
    await handler(req, res);
  });

  app.all('/api/parent/profile', async (req, res) => {
    const handler = await loadHandler('./api/parent/profile.js');
    await handler(req, res);
  });

  app.all('/api/parent/delete-account', async (req, res) => {
    const handler = await loadHandler('./api/parent/delete-account.js');
    await handler(req, res);
  });
}
