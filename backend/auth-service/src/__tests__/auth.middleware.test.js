const { authenticate, authorize } = require('../middleware/auth');

function createMockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.body = payload;
    return res;
  };
  return res;
}

describe('auth-service auth middleware', () => {
  test('authenticate returns 401 when Authorization header is missing', async () => {
    const req = { headers: {} };
    const res = createMockRes();
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('authenticate returns 401 for non-Bearer Authorization scheme', async () => {
    const req = { headers: { authorization: 'Basic abc123' } };
    const res = createMockRes();
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('authenticate returns 401 for malformed JWT', async () => {
    const req = { headers: { authorization: 'Bearer not-a-jwt' } };
    const res = createMockRes();
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('authorize returns 401 when req.user is missing', () => {
    const req = {};
    const res = createMockRes();
    const next = jest.fn();

    authorize('admin')(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('authorize returns 403 when user role is not allowed', () => {
    const req = { user: { role: 'user' } };
    const res = createMockRes();
    const next = jest.fn();

    authorize('admin', 'researcher')(req, res, next);

    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  test('authorize calls next when user role is permitted', () => {
    const req = { user: { role: 'researcher' } };
    const res = createMockRes();
    const next = jest.fn();

    authorize('admin', 'researcher')(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
  });
});
