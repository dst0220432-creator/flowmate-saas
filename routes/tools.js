/**
 * AI 도구 라우트
 */
export default function toolsRoutes(app, loadHandler) {
  app.all('/api/tools/variants', async (req, res) => {
    const handler = await loadHandler('./api/tools/variants.js');
    await handler(req, res);
  });

  app.all('/api/tools/grammar', async (req, res) => {
    const handler = await loadHandler('./api/tools/grammar.js');
    await handler(req, res);
  });

  app.all('/api/tools/sentence-analyzer', async (req, res) => {
    const handler = await loadHandler('./api/tools/sentence-analyzer.js');
    await handler(req, res);
  });

  app.all('/api/tools/monthly-report', async (req, res) => {
    const handler = await loadHandler('./api/tools/monthly-report.js');
    await handler(req, res);
  });

  app.all('/api/tools/leveltest', async (req, res) => {
    const handler = await loadHandler('./api/tools/leveltest.js');
    await handler(req, res);
  });

  app.all('/api/tools/report', async (req, res) => {
    const handler = await loadHandler('./api/tools/report.js');
    await handler(req, res);
  });
}
