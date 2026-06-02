export interface BookingRow {
  id: string;
  slot_id: string;
  customer_id: string;
  status: 'confirmed' | 'cancelled';
  created_at: Date;
}

export interface SlotRow {
  id: string;
  resource_id: string;
  starts_at: Date;
  ends_at: Date;
  capacity: number;
  booked: number;
}

export function serializeBooking(b: BookingRow) {
  return {
    id: b.id,
    slotId: b.slot_id,
    customerId: b.customer_id,
    status: b.status,
    createdAt: new Date(b.created_at).toISOString()
  };
}
