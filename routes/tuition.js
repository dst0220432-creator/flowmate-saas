/**
 * 수업료 라우트
 */
export default function tuitionRoutes(app, loadHandler) {
  app.all('/api/academy/tuition/catalog', async (req, res) => {
    const handler = await loadHandler('./api/academy/tuition/catalog.js');
    await handler(req, res);
  });

  app.all('/api/academy/tuition/assign', async (req, res) => {
    const handler = await loadHandler('./api/academy/tuition/assign.js');
    await handler(req, res);
  });

  app.all('/api/academy/tuition/send', async (req, res) => {
    const handler = await loadHandler('./api/academy/tuition/send.js');
    await handler(req, res);
  });

  app.all('/api/academy/tuition/discounts', async (req, res) => {
    const handler = await loadHandler('./api/academy/tuition/discounts.js');
    await handler(req, res);
  });
}
