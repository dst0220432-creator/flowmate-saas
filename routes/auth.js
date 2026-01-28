/**
 * Auth 라우트
 */
export default function authRoutes(app, loadHandler) {
  app.all('/api/auth/login', async (req, res) => {
    const handler = await loadHandler('./api/auth/login.js');
    await handler(req, res);
  });

  app.all('/api/auth/reset-password', async (req, res) => {
    const handler = await loadHandler('./api/auth/reset-password.js');
    await handler(req, res);
  });

  app.all('/api/auth/find-id', async (req, res) => {
    const handler = await loadHandler('./api/auth/find-id.js');
    await handler(req, res);
  });

  app.all('/api/auth/me', async (req, res) => {
    const handler = await loadHandler('./api/auth/me.js');
    await handler(req, res);
  });

  app.all('/api/auth/register', async (req, res) => {
    const handler = await loadHandler('./api/auth/register.js');
    await handler(req, res);
  });

  app.all('/api/auth/logout', async (req, res) => {
    const handler = await loadHandler('./api/auth/logout.js');
    await handler(req, res);
  });
}
