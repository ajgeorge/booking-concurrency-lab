import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

/**
 * Realistic mixed traffic: 80% slot reads, 15% bookings spread across many
 * slots, 5% cancellations of this VU's own bookings. The question this answers:
 * does the locking strategy wreck throughput when load is spread out (the
 * common case), not just when everyone fights over one slot?
 *
 * Run it: BASE_URL=http://localhost:3000 STRATEGY=pessimistic DURATION=10m k6 run load/mixed.js
 */

const BASE = __ENV.BASE_URL || 'http://localhost:3000';
const STRATEGY = __ENV.STRATEGY || 'pessimistic';
const VUS = parseInt(__ENV.VUS || '100', 10);
const DURATION = __ENV.DURATION || '10m';
const SLOTS = parseInt(__ENV.SLOTS || '50', 10);
const CAPACITY = parseInt(__ENV.CAPACITY || '100', 10);

const serverErrors = new Counter('server_errors');

// Reads 200, bookings 201, cancels 204; 409 = slot filled up, still clean.
http.setResponseCallback(http.expectedStatuses(200, 201, 204, 409));

export const options = {
  scenarios: {
    mixed: {
      executor: 'constant-vus',
      vus: VUS,
      duration: DURATION
    }
  },
  thresholds: {
    http_req_failed: ['rate==0'],
    server_errors: ['count==0']
  }
};

function uuidv4() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function setup() {
  const res = http.post(
    `${BASE}/admin/seed`,
    JSON.stringify({ capacity: CAPACITY, slots: SLOTS, name: `mixed-${STRATEGY}` }),
    {
      headers: { 'Content-Type': 'application/json' },
      responseCallback: http.expectedStatuses(201)
    }
  );
  if (res.status !== 201) {
    throw new Error(`seed failed: ${res.status} ${res.body}`);
  }
  console.log(`seeded ${SLOTS} slots, capacity ${CAPACITY} each, strategy=${STRATEGY}`);
  return { slotIds: res.json().slotIds, runId: uuidv4() };
}

// Per-VU state: bookings this VU made and can later cancel.
const myBookings = [];

export default function (data) {
  const slotId = data.slotIds[Math.floor(Math.random() * data.slotIds.length)];
  const dice = Math.random();

  if (dice < 0.8) {
    const res = http.get(`${BASE}/slots/${slotId}`, {
      responseCallback: http.expectedStatuses(200),
      tags: { op: 'read' }
    });
    if (res.status >= 500) serverErrors.add(1);
    check(res, { 'read ok': (r) => r.status === 200 });
  } else if (dice < 0.95 || myBookings.length === 0) {
    const res = http.post(
      `${BASE}/bookings?strategy=${STRATEGY}`,
      JSON.stringify({ slotId, customerId: uuidv4() }),
      {
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': `${data.runId}-${__VU}-${__ITER}`
        },
        tags: { op: 'book' }
      }
    );
    if (res.status >= 500) serverErrors.add(1);
    if (res.status === 201) myBookings.push(res.json().id);
    check(res, { 'booking clean (201/409)': (r) => r.status === 201 || r.status === 409 });
  } else {
    const bookingId = myBookings.pop();
    const res = http.del(`${BASE}/bookings/${bookingId}`, null, {
      responseCallback: http.expectedStatuses(204),
      tags: { op: 'cancel' }
    });
    if (res.status >= 500) serverErrors.add(1);
    check(res, { 'cancel ok': (r) => r.status === 204 });
  }
}
