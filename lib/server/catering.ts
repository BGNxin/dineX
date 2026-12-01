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

function rateBasisPoints(value: unknown, label: string) {
  const text = String(value ?? '').trim();
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(text)) throw new Error(`${label} must be a percentage from 0 to 100 with at most two decimals.`);
  const [whole, fraction = ''] = text.split('.');
  const basisPoints = BigInt(whole) * BigInt(100) + BigInt((fraction + '00').slice(0, 2));
  if (basisPoints < BigInt(0) || basisPoints > BigInt(10000)) throw new Error(`${label} must be a percentage from 0 to 100.`);
  return { basisPoints, text: `${whole}.${(fraction + '00').slice(0, 2)}` };
}

export function parseCateringTaxFields(line: Record<string, unknown>, label: string, basePaise: bigint) {
  const treatment = line.taxTreatment;
  const allowed = ['not_applicable', 'taxable', 'exempt', 'nil_rated', 'zero_rated', 'non_gst'];
  if (typeof treatment !== 'string' || !allowed.includes(treatment)) throw new Error(`${label} needs an explicit GST treatment.`);
  const cgstPaise = amountPaise(line.cgstAmount === '' || line.cgstAmount == null ? '0' : line.cgstAmount, `${label} CGST`, true);
  const sgstPaise = amountPaise(line.sgstAmount === '' || line.sgstAmount == null ? '0' : line.sgstAmount, `${label} SGST`, true);
  const igstPaise = amountPaise(line.igstAmount === '' || line.igstAmount == null ? '0' : line.igstAmount, `${label} IGST`, true);
  const taxPaise = amountPaise(line.taxAmount === '' || line.taxAmount == null ? '0' : line.taxAmount, `${label} tax amount`, true);
  if (taxPaise !== cgstPaise + sgstPaise + igstPaise) throw new Error(`${label} tax total must equal its CGST, SGST and IGST components.`);
  const component = line.taxComponent;
  if (treatment === 'taxable') {
    const sacCode = requiredText(line.sacCode, `${label} SAC code`, 8, 6);
    if (!/^\d{6,8}$/.test(sacCode)) throw new Error(`${label} SAC code must contain 6 to 8 digits.`);
    const rate = rateBasisPoints(line.taxRatePercent, `${label} GST rate`);
    if (rate.basisPoints === BigInt(0)) throw new Error(`${label} taxable GST rate must be greater than zero.`);
    const expected = (basePaise * rate.basisPoints + BigInt(5000)) / BigInt(10000);
    if (taxPaise !== expected) throw new Error(`${label} tax components must equal the manually confirmed ${rate.text}% GST amount (${moneyString(expected)}).`);
    if (component === 'cgst_sgst') {
      if (igstPaise !== BigInt(0) || (cgstPaise > sgstPaise ? cgstPaise - sgstPaise : sgstPaise - cgstPaise) > BigInt(1)) throw new Error(`${label} intra-state GST must split tax equally between CGST and SGST, allowing one paisa for rounding.`);
    } else if (component === 'igst') {
      if (igstPaise !== expected || cgstPaise !== BigInt(0) || sgstPaise !== BigInt(0)) throw new Error(`${label} inter-state GST must be recorded entirely as IGST.`);
    } else throw new Error(`${label} must select CGST/SGST or IGST.`);
    return { taxTreatment: treatment, sacCode, taxRatePercent: rate.text, taxComponent: component, cgstPaise, sgstPaise, igstPaise, taxPaise };
  }
  if (taxPaise !== BigInt(0) || cgstPaise !== BigInt(0) || sgstPaise !== BigInt(0) || igstPaise !== BigInt(0) || line.taxRatePercent !== undefined && line.taxRatePercent !== '' && line.taxRatePercent !== null) throw new Error(`${label} non-taxable treatment must have zero GST and no rate.`);
  if (component !== undefined && component !== '' && component !== 'none') throw new Error(`${label} non-taxable treatment cannot select a GST component.`);
  if (treatment === 'not_applicable' && taxPaise !== BigInt(0)) throw new Error(`${label} must have zero tax when GST does not apply.`);
  return { taxTreatment: treatment, sacCode: '', taxRatePercent: null, taxComponent: 'none', cgstPaise, sgstPaise, igstPaise, taxPaise };
}

export function validateCateringTaxPolicy(lines: Array<{ taxTreatment: string; taxComponent: string; cgstPaise: bigint; sgstPaise: bigint; igstPaise: bigint }>, profile: { gst_registration_status: string; gstin: string; supplier_state_code: string | null }, venueStateCode: string | null) {
  const taxableLines = lines.filter((line) => line.taxTreatment === 'taxable');
  if (!taxableLines.length) return;
  if (profile.gst_registration_status !== 'regular') throw new Error('Taxable catering lines require the business GST status to be Regular with a verified GSTIN. Composition and unregistered businesses cannot charge GST.');
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(profile.gstin) || !profile.supplier_state_code || profile.gstin.slice(0, 2) !== profile.supplier_state_code) throw new Error('Configure a valid business GSTIN and matching supplier state code before quoting taxable catering.');
  if (!venueStateCode || !/^\d{2}$/.test(venueStateCode)) throw new Error('Enter the event venue state code before quoting taxable catering.');
  const expectedComponent = venueStateCode === profile.supplier_state_code ? 'cgst_sgst' : 'igst';
  if (taxableLines.some((line) => line.taxComponent !== expectedComponent)) throw new Error(`The selected venue and supplier states require ${expectedComponent === 'igst' ? 'IGST' : 'CGST and SGST'} for this supply.`);
}

export function parseQuoteLines(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) throw new Error('Add between 1 and 100 quote lines.');
  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Quote line ${index + 1} is invalid.`);
    const line = entry as Record<string, unknown>;
    const dishId = line.dishId === '' || line.dishId === null || line.dishId === undefined ? null : line.dishId;
    if (dishId !== null && (typeof dishId !== 'string' || !uuidPattern.test(dishId))) throw new Error(`Quote line ${index + 1} has an invalid dish.`);
    if (typeof line.mealSlot !== 'string' || !cateringSlots.includes(line.mealSlot as typeof cateringSlots[number])) throw new Error(`Quote line ${index + 1} needs a valid meal slot.`);
    const quantity = integerQuantity(line.quantity, `Quote line ${index + 1} quantity`);
    const unitRatePaise = amountPaise(line.unitRate, `Quote line ${index + 1} rate`, true);
    const tax = parseCateringTaxFields(line, `Quote line ${index + 1}`, BigInt(quantity) * unitRatePaise);
    const taxPaise = tax.taxPaise;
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
      taxTreatment: tax.taxTreatment,
      sacCode: tax.sacCode,
      taxRatePercent: tax.taxRatePercent,
      taxComponent: tax.taxComponent,
      cgstPaise: tax.cgstPaise,
      sgstPaise: tax.sgstPaise,
      igstPaise: tax.igstPaise,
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
    const quantity = integerQuantity(line.quantity, `Invoice line ${index + 1} billed quantity`);
    const unitRatePaise = amountPaise(line.unitRate, `Invoice line ${index + 1} confirmed rate`, true);
    const tax = parseCateringTaxFields(line, `Invoice line ${index + 1}`, BigInt(quantity) * unitRatePaise);
    const taxPaise = tax.taxPaise;
    const totalPaise = BigInt(quantity) * unitRatePaise + taxPaise;
    if (totalPaise > maxCateringPaise) throw new Error(`Invoice line ${index + 1} total exceeds the supported amount.`);
    return { quoteLineId: line.quoteLineId, quantity, unitRatePaise, ...tax, totalPaise };
  });
}
