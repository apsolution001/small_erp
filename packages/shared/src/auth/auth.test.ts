import { describe, expect, it } from 'vitest';
import { changePasswordRequestSchema, loginRequestSchema, mobileSchema } from './auth.js';

describe('positive cases', () => {
  it.each([
    ['9876543210', '9876543210'],
    ['+91 98765-43210', '9876543210'],
    ['919876543210', '9876543210'],
    ['09876543210', '9876543210'],
  ])('the mobile schema stores %j as the ten digits %j', (input, expected) => {
    expect(mobileSchema.parse(input)).toBe(expected);
  });

  it('accepts any non-empty password at login, because there is no length rule there', () => {
    expect(loginRequestSchema.safeParse({ email: 'a@b.co', password: 'x' }).success).toBe(true);
  });
});

describe('negative cases', () => {
  it.each(['12345', '5876543210', '98765432101', 'abcdefghij'])(
    'the mobile schema rejects %j',
    (input) => {
      expect(mobileSchema.safeParse(input).success).toBe(false);
    },
  );

  it('rejects a new password that is equal to the current one', () => {
    const result = changePasswordRequestSchema.safeParse({
      currentPassword: 'same-password-1',
      newPassword: 'same-password-1',
    });
    expect(result.error?.issues[0]?.path).toEqual(['newPassword']);
  });
});

describe('edge cases', () => {
  it.each(['', '  '])('an empty mobile %j is stored as null', (input) => {
    expect(mobileSchema.parse(input)).toBeNull();
  });
});
