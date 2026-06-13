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

describe('booking under concurrency', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await startTestApp();
  });

  afterAll(async () => {
    await stopTestApp(ctx);
  });

  test('the money test: capacity 1, 200 parallel attempts, exactly one succeeds', async () => {
    const { slotId } = await seedSlot(ctx.app, { capacity: 1 });

    const results = await Promise.all(
      Array.from({ length: 200 }, (_, i) =>
        postBooking(ctx.app, {
          slotId,
          customerId: uuid(),
          key: `money-${slotId}-${i}`,
          strategy: 'pessimistic'
        })
      )
    );

    const ok = results.filter((r) => r.statusCode === 201);
    const conflicts = results.filter((r) => r.statusCode === 409);
    expect(ok).toHaveLength(1);
    expect(conflicts).toHaveLength(199);

    const slot = await getSlot(ctx.app, slotId);
    expect(slot.booked).toBe(1);
    expect(slot.confirmedBookings).toBe(1);
    expect(await countBookings(ctx.pool, slotId)).toBe(1);
  });

  test('capacity 3, 100 parallel attempts, exactly three succeed', async () => {
    const { slotId } = await seedSlot(ctx.app, { capacity: 3 });

    const results = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        postBooking(ctx.app, {
          slotId,
          customerId: uuid(),
          key: `cap3-${slotId}-${i}`,
          strategy: 'pessimistic'
        })
      )
    );

    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(3);
    expect(results.filter((r) => r.statusCode === 409)).toHaveLength(97);
    expect(await countBookings(ctx.pool, slotId)).toBe(3);
  });

  test('the naive strategy loses updates — kept in the repo to prove the race is real', async () => {
    const { slotId } = await seedSlot(ctx.app, { capacity: 1 });

    const results = await Promise.all(
      Array.from({ length: 200 }, (_, i) =>
        postBooking(ctx.app, {
          slotId,
          customerId: uuid(),
          key: `naive-${slotId}-${i}`,
          strategy: 'naive'
        })
      )
    );

    const ok = results.filter((r) => r.statusCode === 201);
    const bookingCount = await countBookings(ctx.pool, slotId);

    // Not deterministic in theory; with 200 parallel attempts against a real
    // Postgres it happens every time in practice. If this ever flakes, that
    // itself is a fun data point — bump the attempt count.
    expect(bookingCount).toBeGreaterThan(1);
    expect(ok.length).toBe(bookingCount);

    // The counter never violates its CHECK constraint — it just lies about
    // how many confirmed bookings actually exist.
    const slot = await getSlot(ctx.app, slotId);
    expect(slot.booked).toBeLessThanOrEqual(slot.capacity);
    expect(slot.confirmedBookings).toBeGreaterThan(slot.capacity);
  });

  test('booking an unknown slot returns 404', async () => {
    const res = await postBooking(ctx.app, {
      slotId: uuid(),
      customerId: uuid(),
      key: `missing-${uuid()}`,
      strategy: 'pessimistic'
    });
    expect(res.statusCode).toBe(404);
  });

  test('cancel frees the slot for rebooking', async () => {
    const { slotId } = await seedSlot(ctx.app, { capacity: 1 });
    const customerId = uuid();

    const first = await postBooking(ctx.app, {
      slotId,
      customerId,
      key: `rebook-a-${slotId}`
    });
    expect(first.statusCode).toBe(201);
    const bookingId = first.json().id;

    const blocked = await postBooking(ctx.app, {
      slotId,
      customerId: uuid(),
      key: `rebook-b-${slotId}`
    });
    expect(blocked.statusCode).toBe(409);

    const cancel = await ctx.app.inject({ method: 'DELETE', url: `/bookings/${bookingId}` });
    expect(cancel.statusCode).toBe(204);

    const slotAfterCancel = await getSlot(ctx.app, slotId);
    expect(slotAfterCancel.booked).toBe(0);

    // Same customer books again — the partial unique index only guards
    // *confirmed* bookings, so this must succeed.
    const rebook = await postBooking(ctx.app, {
      slotId,
      customerId,
      key: `rebook-c-${slotId}`
    });
    expect(rebook.statusCode).toBe(201);

    const cancelAgain = await ctx.app.inject({
      method: 'DELETE',
      url: `/bookings/${bookingId}`
    });
    expect(cancelAgain.statusCode).toBe(409);
  });

  test('same customer cannot double-book one slot even in parallel', async () => {
    const { slotId } = await seedSlot(ctx.app, { capacity: 5 });
    const customerId = uuid();

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        postBooking(ctx.app, {
          slotId,
          customerId,
          key: `dupe-${slotId}-${i}`,
          strategy: 'pessimistic'
        })
      )
    );

    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(await countBookings(ctx.pool, slotId)).toBe(1);
  });
});
