/**
 * 라우트 인덱스
 * 모든 라우트를 등록합니다
 */
import authRoutes from './auth.js';
import academyRoutes from './academy.js';
import attendanceRoutes from './attendance.js';
import tuitionRoutes from './tuition.js';
import parentRoutes from './parent.js';
import studentRoutes from './student.js';
import toolsRoutes from './tools.js';

export default function registerRoutes(app, loadHandler) {
  // Health Check
  app.get('/api/health', async (req, res) => {
    const handler = await loadHandler('./api/health.js');
    await handler(req, res);
  });

  // 도메인별 라우트 등록
  authRoutes(app, loadHandler);
  academyRoutes(app, loadHandler);
  attendanceRoutes(app, loadHandler);
  tuitionRoutes(app, loadHandler);
  parentRoutes(app, loadHandler);
  studentRoutes(app, loadHandler);
  toolsRoutes(app, loadHandler);

  // Superadmin API
  app.all('/api/superadmin/academies', async (req, res) => {
    const handler = await loadHandler('./api/superadmin/academies.js');
    await handler(req, res);
  });

  app.all('/api/superadmin/stats', async (req, res) => {
    const handler = await loadHandler('./api/superadmin/stats.js');
    await handler(req, res);
  });

  app.all('/api/superadmin/environment', async (req, res) => {
    const handler = await loadHandler('./api/superadmin/environment.js');
    await handler(req, res);
  });

  // Notifications
  app.all('/api/notifications', async (req, res) => {
    const handler = await loadHandler('./api/notifications.js');
    await handler(req, res);
  });

  // Upload
  app.all('/api/upload', async (req, res) => {
    const handler = await loadHandler('./api/upload.js');
    await handler(req, res);
  });

  // Payment
  app.all('/api/payment/request', async (req, res) => {
    const handler = await loadHandler('./api/payment/request.js');
    await handler(req, res);
  });

  // Webhooks
  app.all('/api/webhooks/payssam', async (req, res) => {
    const handler = await loadHandler('./api/webhooks/payssam.js');
    await handler(req, res);
  });

  // Messages
  app.all('/api/messages', async (req, res) => {
    const handler = await loadHandler('./api/messages.js');
    await handler(req, res);
  });
}
