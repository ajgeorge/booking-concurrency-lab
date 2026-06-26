import {
  type TestContext,
  countBookings,
  getSlot,
  postBooking,
  seedSlot,
  startTestApp,
  stopTestApp,
  uuid
} from './helpers';

describe('optimistic strategy', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await startTestApp();
  });

  afterAll(async () => {
    await stopTestApp(ctx);
  });

  test('capacity 1, 200 parallel attempts, exactly one succeeds', async () => {
    const { slotId } = await seedSlot(ctx.app, { capacity: 1 });

    const results = await Promise.all(
      Array.from({ length: 200 }, (_, i) =>
        postBooking(ctx.app, {
          slotId,
          customerId: uuid(),
          key: `opt-money-${slotId}-${i}`,
          strategy: 'optimistic'
        })
      )
    );

    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    // Losers get a clean 409 — either "fully booked" or "retries exhausted".
    expect(results.filter((r) => r.statusCode === 409)).toHaveLength(199);

    const slot = await getSlot(ctx.app, slotId);
    expect(slot.booked).toBe(1);
    expect(slot.confirmedBookings).toBe(1);
    expect(await countBookings(ctx.pool, slotId)).toBe(1);
  });

  test('under low contention it books without conflict', async () => {
    const { slotId } = await seedSlot(ctx.app, { capacity: 10 });

    for (let i = 0; i < 5; i++) {
      const res = await postBooking(ctx.app, {
        slotId,
        customerId: uuid(),
        key: `opt-seq-${slotId}-${i}`,
        strategy: 'optimistic'
      });
      expect(res.statusCode).toBe(201);
    }
    expect(await countBookings(ctx.pool, slotId)).toBe(5);
  });
});
