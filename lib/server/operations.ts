import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { decimalToMinor, fromMinor, validateReason } from '../order-domain.ts';

export const mealSlots = ['tea', 'breakfast', 'lunch', 'eveningTea', 'dinner'] as const;
export const operationPageSize = 50;

export function requiredText(value: unknown, label: string, max: number, min = 1) {
  if (typeof value !== 'string') throw new Error(`${label} is required.`);
  const normalized = value.trim().replace(/\s+/g, ' ');
  if (normalized.length < min || normalized.length > max) throw new Error(`${label} must be between ${min} and ${max} characters.`);
  return normalized;
}

export function optionalText(value: unknown, label: string, max: number) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.trim().length > max) throw new Error(`${label} must be at most ${max} characters.`);
  return value.trim();
}

export function validDate(value: unknown, label = 'Date') {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${label} must use YYYY-MM-DD.`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) throw new Error(`${label} is not a valid calendar date.`);
  return value;
}

export function validMoney(value: unknown, label: string, allowZero = false) {
  const minor = decimalToMinor(value, label, 100000000000);
  if (allowZero ? minor < 0 : minor <= 0) throw new Error(`${label} must be ${allowZero ? 'zero or greater' : 'greater than zero'}.`);
  return fromMinor(minor);
}

export function quantityMilli(value: unknown, label: string) {
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1000000 || Math.round(quantity * 1000) !== quantity * 1000) throw new Error(`${label} must be a positive quantity with at most three decimal places.`);
  return Math.round(quantity * 1000);
}

export function multiplyQuantityRate(quantityMillis: number, unitRate: number) {
  const ratePaise = BigInt(decimalToMinor(unitRate, 'Unit rate', 100000000000));
  const linePaise = (BigInt(quantityMillis) * ratePaise + BigInt(500)) / BigInt(1000);
  if (linePaise > BigInt(100000000000)) throw new Error('Line total is outside the supported range.');
  return fromMinor(Number(linePaise));
}

export function idempotencyKey(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._:-]{8,128}$/.test(value.trim())) throw new Error('A valid idempotency key is required.');
  return value.trim();
}

export function stableHash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function offsetFrom(value: unknown) {
  const offset = Number(value ?? 0);
  return Number.isSafeInteger(offset) && offset > 0 ? Math.min(offset, 100000) : 0;
}

export function pageResult<T>(rows: T[], offset: number) {
  return { rows: rows.slice(0, operationPageSize), hasMore: rows.length > operationPageSize, nextOffset: offset + operationPageSize };
}

export function parseLines(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) throw new Error('Add between 1 and 100 line items.');
  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Line ${index + 1} is invalid.`);
    const line = entry as Record<string, unknown>;
    return {
      dishId: typeof line.dishId === 'string' && line.dishId ? line.dishId : null,
      description: requiredText(line.description, `Line ${index + 1} description`, 160),
      quantity: quantityMilli(line.quantity, `Line ${index + 1} quantity`),
      unit: requiredText(line.unit, `Line ${index + 1} unit`, 24),
      unitRate: validMoney(line.unitRate, `Line ${index + 1} unit rate`, true),
    };
  });
}

type WeeklyMenuItem = { weekday: number; mealSlot: string; dishId: string; available: boolean; isSpecial: boolean; priceOverride: number | null };

export function parseWeeklyMenuItems(value: unknown): WeeklyMenuItem[] {
  if (!Array.isArray(value) || value.length > 300) throw new Error('Menu items must be a list of at most 300 entries.');
  const seen = new Set<string>();
  const items = value.map((entry, index): WeeklyMenuItem => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Menu item ${index + 1} is invalid.`);
    const item = entry as Record<string, unknown>;
    const weekday = Number(item.weekday);
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) throw new Error(`Menu item ${index + 1} weekday must be 1 through 7 (Monday through Sunday).`);
    if (typeof item.mealSlot !== 'string' || !mealSlots.includes(item.mealSlot as typeof mealSlots[number])) throw new Error(`Menu item ${index + 1} has an unsupported meal slot.`);
    if (typeof item.dishId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.dishId)) throw new Error(`Menu item ${index + 1} needs a valid dish.`);
    if (item.available !== undefined && typeof item.available !== 'boolean') throw new Error(`Menu item ${index + 1} availability must be true or false.`);
    if (item.isSpecial !== undefined && typeof item.isSpecial !== 'boolean') throw new Error(`Menu item ${index + 1} special marker must be true or false.`);
    const key = `${weekday}:${item.mealSlot}:${item.dishId}`;
    if (seen.has(key)) throw new Error('A dish may appear only once per weekday and meal slot.');
    seen.add(key);
    return {
      weekday,
      mealSlot: item.mealSlot,
      dishId: item.dishId,
      available: item.available !== false,
      isSpecial: item.isSpecial === true,
      priceOverride: item.priceOverride === undefined || item.priceOverride === null || item.priceOverride === '' ? null : validMoney(item.priceOverride, `Menu item ${index + 1} price`, true),
    };
  });
  const specialDays = new Set<number>();
  for (const item of items) {
    if (!item.isSpecial) continue;
    if (specialDays.has(item.weekday)) throw new Error('Only one special dish can be highlighted per day.');
    specialDays.add(item.weekday);
  }
  return items;
}

export function lineTotal(lines: ReturnType<typeof parseLines>) {
  const total = lines.reduce((sum, line) => sum + BigInt(decimalToMinor(multiplyQuantityRate(line.quantity, line.unitRate), 'Line total', 100000000000)), BigInt(0));
  if (total > BigInt(100000000000)) throw new Error('Purchase total is outside the supported range.');
  return fromMinor(Number(total));
}

export async function jsonBodyLimited(request: Request, maxBytes = 1048576) {
  const { readLimitedJson } = await import('../provider-auth');
  return readLimitedJson(request, maxBytes);
}

export function asRecord(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('A JSON object body is required.');
  return body as Record<string, unknown>;
}

export async function recordReversal(client: PoolClient | Pool, query: string, id: string, actorId: string, reasonValue: unknown) {
  const reason = validateReason(reasonValue);
  await client.query(query, [id, actorId, reason]);
  return reason;
}
