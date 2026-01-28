/**
 * Health Check API 테스트 (단순화)
 */

describe('Health Check API', () => {
  test('health 모듈이 존재해야 함', async () => {
    const module = await import('../api/health.js');
    expect(module.default).toBeDefined();
    expect(typeof module.default).toBe('function');
  });

  test('핸들러가 응답을 반환해야 함', async () => {
    const module = await import('../api/health.js');
    const handler = module.default;

    const mockReq = { method: 'GET' };
    const mockRes = {
      status: function(code) {
        this.statusCode = code;
        return this;
      },
      json: function(data) {
        this.body = data;
        return this;
      },
      setHeader: function() {
        return this;
      },
    };

    await handler(mockReq, mockRes);

    // Firebase가 초기화되지 않은 상태에서도 응답 반환
    expect(mockRes.body).toBeDefined();
    expect(mockRes.body.status).toBeDefined();
    expect(mockRes.body.checks).toBeDefined();
  });

  test('POST 요청은 405 반환', async () => {
    const module = await import('../api/health.js');
    const handler = module.default;

    const mockReq = { method: 'POST' };
    const mockRes = {
      status: function(code) {
        this.statusCode = code;
        return this;
      },
      json: function(data) {
        this.body = data;
        return this;
      },
      setHeader: function() {
        return this;
      },
    };

    await handler(mockReq, mockRes);

    expect(mockRes.statusCode).toBe(405);
  });
});
