import { requestHash } from '../../src/services/idempotency';

describe('requestHash', () => {
  test('is insensitive to JSON key order', () => {
    const a = requestHash({ slotId: 's-1', customerId: 'c-1', nested: { x: 1, y: [1, 2] } });
    const b = requestHash({ nested: { y: [1, 2], x: 1 }, customerId: 'c-1', slotId: 's-1' });
    expect(a).toBe(b);
  });

  test('differs when the payload differs', () => {
    expect(requestHash({ slotId: 's-1', customerId: 'c-1' })).not.toBe(
      requestHash({ slotId: 's-1', customerId: 'c-2' })
    );
  });

  test('array order matters (arrays are not sets)', () => {
    expect(requestHash({ a: [1, 2] })).not.toBe(requestHash({ a: [2, 1] }));
  });
});
