import {
  type TestContext,
  countBookings,
  postBooking,
  seedSlot,
  startTestApp,
  stopTestApp,
  uuid
} from './helpers';

describe('idempotency layer', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await startTestApp();
  });

  afterAll(async () => {
    await stopTestApp(ctx);
  });

  test('replay: same key twice returns the same booking, one row in the db', async () => {
    const { slotId } = await seedSlot(ctx.app, { capacity: 5 });
    const customerId = uuid();
    const key = `replay-${slotId}`;

    const first = await postBooking(ctx.app, { slotId, customerId, key });
    expect(first.statusCode).toBe(201);
    expect(first.headers['idempotent-replay']).toBeUndefined();

    const second = await postBooking(ctx.app, { slotId, customerId, key });
    expect(second.statusCode).toBe(201);
    expect(second.headers['idempotent-replay']).toBe('true');
    expect(second.json().id).toBe(first.json().id);

    expect(await countBookings(ctx.pool, slotId)).toBe(1);
  });

  test('concurrent duplicates with one key never create two bookings', async () => {
    const { slotId } = await seedSlot(ctx.app, { capacity: 5 });
    const customerId = uuid();
    const key = `concurrent-${slotId}`;

    const results = await Promise.all(
      Array.from({ length: 20 }, () => postBooking(ctx.app, { slotId, customerId, key }))
    );

    const byStatus = results.reduce<Record<number, number>>((acc, r) => {
      acc[r.statusCode] = (acc[r.statusCode] ?? 0) + 1;
      return acc;
    }, {});

    // Every response is either the booking (fresh or replayed) or a clean
    // "in progress, retry" — and the database has exactly one row.
    for (const r of results) {
      expect([201, 409]).toContain(r.statusCode);
    }
    expect(byStatus[201] ?? 0).toBeGreaterThanOrEqual(1);
    expect(await countBookings(ctx.pool, slotId)).toBe(1);

    // Everyone who got a 201 got the SAME booking.
    const ids = new Set(
      results.filter((r) => r.statusCode === 201).map((r) => r.json().id)
    );
    expect(ids.size).toBe(1);
  });

  test('key reuse with a different payload is rejected with 422', async () => {
    const { slotId } = await seedSlot(ctx.app, { capacity: 5 });
    const key = `reuse-${slotId}`;

    const first = await postBooking(ctx.app, { slotId, customerId: uuid(), key });
    expect(first.statusCode).toBe(201);

    const second = await postBooking(ctx.app, { slotId, customerId: uuid(), key });
    expect(second.statusCode).toBe(422);
  });

  test('business rejections are stored and replayed too', async () => {
    const { slotId } = await seedSlot(ctx.app, { capacity: 1 });
    await postBooking(ctx.app, { slotId, customerId: uuid(), key: `fill-${slotId}` });

    const customerId = uuid();
    const key = `full-${slotId}`;
    const first = await postBooking(ctx.app, { slotId, customerId, key });
    expect(first.statusCode).toBe(409);
    expect(first.headers['idempotent-replay']).toBeUndefined();

    // The retry replays the stored 409 rather than re-executing the booking.
    const retry = await postBooking(ctx.app, { slotId, customerId, key });
    expect(retry.statusCode).toBe(409);
    expect(retry.headers['idempotent-replay']).toBe('true');
  });

  test('missing Idempotency-Key header is a 400', async () => {
    const { slotId } = await seedSlot(ctx.app, { capacity: 1 });
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/bookings',
      payload: { slotId, customerId: uuid() }
    });
    expect(res.statusCode).toBe(400);
  });
});
