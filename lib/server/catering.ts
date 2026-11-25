import type { PoolClient } from 'pg';
import type { AuthUser } from './auth';
import { hasPermission } from './permissions';
import { decimalToMinor } from '../order-domain.ts';
import { optionalText, requiredText } from './operations';

export const cateringSlots = ['tea', 'breakfast', 'lunch', 'eveningTea', 'dinner'] as const;
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const maxCateringPaise = BigInt(100000000000);

export async function hasCurrentPermission(client: PoolClient, actor: AuthUser, permission: string) {
  const persisted = await client.query('SELECT active,deleted_at,role,permissions,auth_version FROM dinex_users WHERE id=$1 FOR SHARE', [actor.id]);
  const row = persisted.rows[0];
  return Boolean(row?.active && !row.deleted_at && row.auth_version === actor.authVersion && hasPermission({ ...actor, role: row.role, permissions: row.permissions }, permission));
}

export function integerQuantity(value: unknown, label: string, max = 100000) {
  const quantity = Number(value);
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > max) throw new Error(`${label} must be a whole number from 1 to ${max}.`);
  return quantity;
}

export function amountPaise(value: unknown, label: string, allowZero = false) {
  const amount = BigInt(decimalToMinor(value, label, Number(maxCateringPaise)));
  if (allowZero ? amount < BigInt(0) : amount <= BigInt(0)) throw new Error(`${label} must be ${allowZero ? 'zero or greater' : 'greater than zero'}.`);
  return amount;
}

export function moneyString(paise: bigint) {
  const zero = BigInt(0);
  const scale = BigInt(100);
  const negative = paise < zero;
  const absolute = negative ? -paise : paise;
  return `${negative ? '-' : ''}${absolute / scale}.${String(absolute % scale).padStart(2, '0')}`;
}

export function parseQuoteLines(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) throw new Error('Add between 1 and 100 quote lines.');
  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Quote line ${index + 1} is invalid.`);
    const line = entry as Record<string, unknown>;
    const dishId = line.dishId === '' || line.dishId === null || line.dishId === undefined ? null : line.dishId;
    if (dishId !== null && (typeof dishId !== 'string' || !uuidPattern.test(dishId))) throw new Error(`Quote line ${index + 1} has an invalid dish.`);
    if (typeof line.mealSlot !== 'string' || !cateringSlots.includes(line.mealSlot as typeof cateringSlots[number])) throw new Error(`Quote line ${index + 1} needs a valid meal slot.`);
    if (line.taxAmount === undefined || line.taxAmount === null || line.taxAmount === '') throw new Error(`Enter an explicit tax amount for quote line ${index + 1}; use 0 when no tax applies.`);
    const quantity = integerQuantity(line.quantity, `Quote line ${index + 1} quantity`);
    const unitRatePaise = amountPaise(line.unitRate, `Quote line ${index + 1} rate`, true);
    const taxPaise = amountPaise(line.taxAmount, `Quote line ${index + 1} tax amount`, true);
    const totalPaise = BigInt(quantity) * unitRatePaise + taxPaise;
    if (totalPaise > maxCateringPaise) throw new Error(`Quote line ${index + 1} total exceeds the supported amount.`);
    return {
      lineNumber: index + 1,
      dishId: dishId as string | null,
      mealSlot: line.mealSlot,
      itemName: requiredText(line.itemName, `Quote line ${index + 1} item name`, 160),
      localName: optionalText(line.localName, `Quote line ${index + 1} local name`, 160),
      quantity,
      unitRatePaise,
      taxPaise,
      totalPaise,
    };
  });
}

export function parseInvoiceLines(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) throw new Error('Add at least one manually confirmed invoice line.');
  const seen = new Set<string>();
  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Invoice line ${index + 1} is invalid.`);
    const line = entry as Record<string, unknown>;
    if (typeof line.quoteLineId !== 'string' || !uuidPattern.test(line.quoteLineId) || seen.has(line.quoteLineId)) throw new Error(`Invoice line ${index + 1} needs a unique quote line reference.`);
    seen.add(line.quoteLineId);
    if (line.taxAmount === undefined || line.taxAmount === null || line.taxAmount === '') throw new Error(`Enter an explicit tax amount for invoice line ${index + 1}; use 0 when no tax applies.`);
    const quantity = integerQuantity(line.quantity, `Invoice line ${index + 1} billed quantity`);
    const unitRatePaise = amountPaise(line.unitRate, `Invoice line ${index + 1} confirmed rate`, true);
    const taxPaise = amountPaise(line.taxAmount, `Invoice line ${index + 1} confirmed tax amount`, true);
    const totalPaise = BigInt(quantity) * unitRatePaise + taxPaise;
    if (totalPaise > maxCateringPaise) throw new Error(`Invoice line ${index + 1} total exceeds the supported amount.`);
    return { quoteLineId: line.quoteLineId, quantity, unitRatePaise, taxPaise, totalPaise };
  });
}
