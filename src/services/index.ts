import { bookNaive } from './booking-naive';
import { bookOptimistic } from './booking-optimistic';
import { bookPessimistic } from './booking-pessimistic';
import type { BookingStrategy } from './strategy';

/**
 * The lab dial: `POST /bookings?strategy=...` picks the implementation, so the
 * same load test can be pointed at each one and the results compared.
 */
export const strategies: Record<string, BookingStrategy> = {
  naive: bookNaive,
  pessimistic: bookPessimistic,
  optimistic: bookOptimistic
};

export const STRATEGY_NAMES = Object.keys(strategies);
export const DEFAULT_STRATEGY = 'pessimistic';
