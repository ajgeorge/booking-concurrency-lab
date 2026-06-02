export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class NotFound extends HttpError {
  constructor(what: string) {
    super(404, `${what} not found`);
  }
}

export class Conflict extends HttpError {
  constructor(message: string) {
    super(409, message);
  }
}

export class UnprocessableEntity extends HttpError {
  constructor(message: string) {
    super(422, message);
  }
}

const UNIQUE_VIOLATION = '23505';

/**
 * Map database constraint violations onto clean API errors. The partial unique
 * index on bookings means "same customer, same slot, both confirmed" can only
 * ever surface as a unique violation — a 409, not a 500.
 */
export function translateDbError(e: unknown): unknown {
  if (
    typeof e === 'object' &&
    e !== null &&
    (e as { code?: string }).code === UNIQUE_VIOLATION
  ) {
    return new Conflict('customer already has a confirmed booking for this slot');
  }
  return e;
}
