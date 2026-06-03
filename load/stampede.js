import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

/**
 * The stampede: VUS virtual users each fire exactly one booking at the same
 * slot, all at once. Correct outcome regardless of strategy:
 *
 *   - exactly CAPACITY requests get 201
 *   - everyone else gets a clean 409
 *   - zero 5xx
 *   - confirmed bookings == booked counter == CAPACITY (no overbooking, no drift)
 *
 * Run it: BASE_URL=http://localhost:3000 STRATEGY=naive|pessimistic|optimistic k6 run load/stampede.js
 */

const BASE = __ENV.BASE_URL || 'http://localhost:3000';
const STRATEGY = __ENV.STRATEGY || 'pessimistic';
const CAPACITY = parseInt(__ENV.CAPACITY || '10', 10);
const VUS = parseInt(__ENV.VUS || '500', 10);

const created = new Counter('bookings_created');
const rejected = new Counter('bookings_rejected');
const serverErrors = new Counter('server_errors');
const overbookings = new Counter('overbookings');
const counterDrift = new Counter('counter_drift');

// 201 (booked) and 409 (slot full) are both *correct* outcomes here.
http.setResponseCallback(http.expectedStatuses(201, 409));

export const options = {
  scenarios: {
    stampede: {
      executor: 'per-vu-iterations',
      vus: VUS,
      iterations: 1,
      maxDuration: '2m'
    }
  },
  thresholds: {
    bookings_created: [`count==${CAPACITY}`],
    server_errors: ['count==0'],
    overbookings: ['count==0'],
    counter_drift: ['count==0'],
    checks: ['rate==1']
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
    JSON.stringify({ capacity: CAPACITY, name: `stampede-${STRATEGY}` }),
    {
      headers: { 'Content-Type': 'application/json' },
      responseCallback: http.expectedStatuses(201)
    }
  );
  if (res.status !== 201) {
    throw new Error(`seed failed: ${res.status} ${res.body}`);
  }
  const body = res.json();
  const slotId = body.slotIds[0];
  console.log(`seeded slot ${slotId} capacity=${CAPACITY} strategy=${STRATEGY} vus=${VUS}`);
  return { slotId, runId: uuidv4() };
}

export default function (data) {
  const res = http.post(
    `${BASE}/bookings?strategy=${STRATEGY}`,
    JSON.stringify({ slotId: data.slotId, customerId: uuidv4() }),
    {
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': `${data.runId}-vu-${__VU}`
      }
    }
  );

  if (res.status === 201) created.add(1);
  else if (res.status === 409) rejected.add(1);
  else if (res.status >= 500) serverErrors.add(1);

  check(res, {
    'clean outcome (201 or 409)': (r) => r.status === 201 || r.status === 409
  });
}

export function teardown(data) {
  const res = http.get(`${BASE}/slots/${data.slotId}`, {
    responseCallback: http.expectedStatuses(200)
  });
  const slot = res.json();
  console.log(
    `final slot state: capacity=${slot.capacity} booked=${slot.booked} confirmedBookings=${slot.confirmedBookings}`
  );
  if (slot.confirmedBookings > slot.capacity) {
    overbookings.add(slot.confirmedBookings - slot.capacity);
  }
  if (slot.confirmedBookings !== slot.booked) {
    counterDrift.add(Math.abs(slot.confirmedBookings - slot.booked));
  }
}
