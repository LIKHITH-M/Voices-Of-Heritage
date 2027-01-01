const {
  registerSchema,
  updateProfileSchema,
  validate,
} = require('../validations/auth.schema');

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

describe('auth-service validation schemas', () => {
  test('registerSchema accepts valid registration payload', () => {
    const parsed = registerSchema.safeParse({
      name: 'Asha Rao',
      email: 'asha@example.com',
      password: 'Password1',
      role: 'researcher',
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data.role).toBe('researcher');
  });

  test('registerSchema rejects weak passwords and invalid roles', () => {
    const parsed = registerSchema.safeParse({
      name: 'A',
      email: 'not-an-email',
      password: 'weak',
      role: 'admin',
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error.errors.length).toBeGreaterThanOrEqual(3);
  });

  test('updateProfileSchema accepts valid heritage interests array', () => {
    const parsed = updateProfileSchema.safeParse({
      name: 'Vikram',
      heritage_interests: ['Temples', 'Murals'],
      notification_push: false,
    });
    expect(parsed.success).toBe(true);
  });

  test('validate middleware returns 400 with field details on invalid body', () => {
    const req = { body: { name: 'X' } };
    const res = createMockRes();
    const next = jest.fn();

    validate(updateProfileSchema)(req, res, next);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(Array.isArray(res.body.details)).toBe(true);
    expect(next).not.toHaveBeenCalled();
  });

  test('validate middleware attaches validatedData and calls next on valid body', () => {
    const req = { body: { name: 'Meera' } };
    const res = createMockRes();
    const next = jest.fn();

    validate(updateProfileSchema)(req, res, next);

    expect(req.validatedData).toEqual({ name: 'Meera' });
    expect(next).toHaveBeenCalledTimes(1);
  });
});
