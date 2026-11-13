export const mealSlots = ['tea', 'breakfast', 'lunch', 'eveningTea', 'dinner'] as const;
export type MealSlot = typeof mealSlots[number];
export type OrderSource = 'staff' | 'provider';
export type PaymentMethod = 'cash' | 'upi' | 'bank' | 'other';

export type NormalizedOrder = {
  customerId?: string;
  customerName: string;
  phone: string | null;
  provider: string | null;
  providerOrderId: string | null;
  providerCustomerRef: string | null;
  serviceDate: string;
  mealSlot: MealSlot;
  lines: Array<{ dishId: string | null; description: string; quantity: number; unitRate: number; lineTotal: number }>;
  subtotal: number;
};

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max = 160) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function decimalToMinor(value: unknown, label: string, max: number, precision = 2) {
  const raw = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
  const pattern = precision === 2 ? /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/ : /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/;
  const match = pattern.exec(raw);
  if (!match) throw new Error(`${label} must be a valid decimal with at most ${precision} decimal places.`);
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(precision, '0'));
  const scale = 10 ** precision;
  const valueMinor = whole * scale + fraction;
  if (!Number.isSafeInteger(valueMinor) || valueMinor > max) throw new Error(`${label} is outside the supported range.`);
  return valueMinor;
}

export const fromMinor = (value: number) => value / 100;

const validServiceDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
};

export function normalizeIndividualOrder(value: unknown, source: OrderSource, configuredProvider?: string): NormalizedOrder {
  if (!object(value)) throw new Error('Order details are required.');
  const customerName = text(value.customerName, 120);
  if (source === 'provider' && customerName.length < 2) throw new Error('Enter a valid customer name.');
  const serviceDate = value.serviceDate;
  if (!validServiceDate(serviceDate)) throw new Error('Choose a valid service date.');
  const mealSlot = value.mealSlot;
  if (typeof mealSlot !== 'string' || !mealSlots.includes(mealSlot as MealSlot)) throw new Error('Choose a supported meal slot.');
  if (!Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > 50) throw new Error('Add between 1 and 50 order lines.');

  const lines = value.lines.map((raw) => {
    if (!object(raw)) throw new Error('Order line is invalid.');
    const description = text(raw.description, 120);
    const quantity = raw.quantity;
    if (!description) throw new Error('Every line needs a dish name.');
    if (!Number.isSafeInteger(quantity) || (quantity as number) < 1 || (quantity as number) > 10000) throw new Error('Quantity must be a whole number from 1 to 10,000.');
    const ratePaise = decimalToMinor(raw.unitRate, 'Rate', 100000000);
    if (ratePaise < 1) throw new Error('Rate must be greater than zero.');
    const lineTotalPaise = ratePaise * (quantity as number);
    if (!Number.isSafeInteger(lineTotalPaise) || lineTotalPaise > 100000000000) throw new Error('Order line total is too large.');
    return { dishId: text(raw.dishId, 80) || null, description, quantity: quantity as number, unitRate: fromMinor(ratePaise), lineTotal: fromMinor(lineTotalPaise) };
  });
  const subtotalPaise = lines.reduce((sum, line) => sum + Math.round(line.lineTotal * 100), 0);
  if (!Number.isSafeInteger(subtotalPaise) || subtotalPaise <= 0 || subtotalPaise > 100000000000) throw new Error('Order total is outside the supported range.');

  if (source === 'staff') {
    const customerId = text(value.customerId, 64);
    if (!UUID.test(customerId)) throw new Error('Select a valid mess customer.');
    return { customerId, customerName, phone: text(value.phone, 30) || null, provider: null, providerOrderId: null, providerCustomerRef: null, serviceDate, mealSlot: mealSlot as MealSlot, lines, subtotal: fromMinor(subtotalPaise) };
  }

  const provider = text(configuredProvider, 48).toLowerCase();
  const providerOrderId = text(value.providerOrderId, 160);
  const providerCustomerRef = text(value.providerCustomerRef, 160);
  if (!/^[a-z0-9][a-z0-9._-]{1,47}$/.test(provider) || !providerOrderId || !providerCustomerRef) throw new Error('Configured provider, order reference, and customer reference are required.');
  return { customerName, phone: text(value.phone, 30) || null, provider, providerOrderId, providerCustomerRef, serviceDate, mealSlot: mealSlot as MealSlot, lines, subtotal: fromMinor(subtotalPaise) };
}

export function nextOrderStatus(current: string, next: unknown): string {
  const transitions: Record<string, string[]> = {
    New: ['Accepted', 'Rejected', 'Cancelled'],
    Accepted: ['Preparing', 'Cancelled'],
    Preparing: ['Ready'],
    Ready: ['Dispatched'],
    Dispatched: ['Delivered'],
  };
  if (typeof next !== 'string' || !transitions[current]?.includes(next)) throw new Error(`Cannot move an order from ${current} to ${String(next)}.`);
  return next;
}

export function calculateIndividualInvoice(subtotal: number, input: unknown) {
  if (!object(input)) throw new Error('Invoice details are required.');
  const subtotalPaise = decimalToMinor(subtotal, 'Subtotal', 100000000000);
  const discountType = input.discountType ?? 'fixed';
  if (discountType !== 'fixed' && discountType !== 'percent') throw new Error('Enter a valid discount type.');
  const discountScale = discountType === 'percent' ? 10000 : 100000000000;
  const discountMinor = decimalToMinor(input.discountValue ?? 0, 'Discount', discountScale);
  if (discountType === 'percent' && discountMinor > 10000) throw new Error('Percentage discount cannot exceed 100%.');
  if (discountType === 'fixed' && discountMinor > subtotalPaise) throw new Error('Fixed discount cannot exceed the order subtotal.');
  const taxRateHundredths = decimalToMinor(input.taxRate, 'Tax rate', 10000);
  const discountAmountPaise = discountType === 'percent' ? Math.round(subtotalPaise * discountMinor / 10000) : discountMinor;
  const taxablePaise = subtotalPaise - discountAmountPaise;
  const taxAmountPaise = Math.round(taxablePaise * taxRateHundredths / 10000);
  const totalPaise = taxablePaise + taxAmountPaise;
  if (totalPaise <= 0 || totalPaise > 100000000000) throw new Error('Invoice total must be greater than zero and within the supported range.');
  return { subtotal: fromMinor(subtotalPaise), discountAmount: fromMinor(discountAmountPaise), taxRate: fromMinor(taxRateHundredths), taxAmount: fromMinor(taxAmountPaise), total: fromMinor(totalPaise) };
}

export function normalizePaymentAllocations(value: unknown) {
  if (!object(value)) throw new Error('Allocation details are required.');
  const idempotencyKey = text(value.idempotencyKey, 128);
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) throw new Error('A valid idempotency key is required.');
  const rawAllocations = value.allocations;
  if (!Array.isArray(rawAllocations) || rawAllocations.length < 1 || rawAllocations.length > 100) throw new Error('Allocate an amount to between 1 and 100 invoices.');
  const seen = new Set<string>();
  const allocations = rawAllocations.map((raw) => {
    if (!object(raw) || typeof raw.invoiceId !== 'string' || !UUID.test(raw.invoiceId) || seen.has(raw.invoiceId)) throw new Error('Each invoice must appear once in the allocation list.');
    seen.add(raw.invoiceId);
    const amountPaise = decimalToMinor(raw.amount, 'Allocation amount', 100000000000);
    if (!amountPaise) throw new Error('Allocation amount must be greater than zero.');
    return { invoiceId: raw.invoiceId, amount: fromMinor(amountPaise), amountPaise };
  });
  const totalPaise = allocations.reduce((sum, allocation) => sum + allocation.amountPaise, 0);
  return { idempotencyKey, allocations, totalPaise };
}

export function normalizePayment(value: unknown) {
  if (!object(value)) throw new Error('Payment details are required.');
  const amountPaise = decimalToMinor(value.amount, 'Payment amount', 100000000000);
  if (!amountPaise) throw new Error('Payment amount must be greater than zero.');
  const method = value.method;
  if (typeof method !== 'string' || !['cash', 'upi', 'bank', 'other'].includes(method)) throw new Error('Choose a supported payment method.');
  const idempotencyKey = text(value.idempotencyKey, 128);
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) throw new Error('A valid idempotency key is required.');
  const allocations = value.allocations === undefined || value.allocations === null ? [] : normalizePaymentAllocations({
    idempotencyKey: `${idempotencyKey.slice(0, 117)}:initial`, allocations: value.allocations,
  }).allocations;
  const allocatedPaise = allocations.reduce((sum, allocation) => sum + allocation.amountPaise, 0);
  if (allocatedPaise > amountPaise) throw new Error('Invoice allocations cannot exceed the payment amount.');
  return { amount: fromMinor(amountPaise), amountPaise, method, idempotencyKey, allocations, allocatedPaise, unallocatedPaise: amountPaise - allocatedPaise };
}

export function validateReason(value: unknown) {
  const reason = text(value, 500);
  if (reason.length < 5) throw new Error('Enter a reason of at least 5 characters.');
  return reason;
}
