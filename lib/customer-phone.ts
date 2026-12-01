const phoneCharacters = /^\+?[0-9 ()-]+$/;

export function normalizeMessCustomerPhone(value: unknown): { display: string | null; normalized: string | null } {
  if (value === undefined || value === null || value === '') return { display: null, normalized: null };
  if (typeof value !== 'string') throw new Error('Enter a valid customer phone number.');

  const display = value.trim();
  if (!display) return { display: null, normalized: null };
  if (display.length > 30 || !phoneCharacters.test(display)) throw new Error('Enter a valid customer phone number.');

  const digits = display.replace(/\D/g, '');
  let normalized: string;
  if (display.startsWith('+')) {
    if (digits.length < 7 || digits.length > 15) throw new Error('Enter a valid international phone number with country code.');
    normalized = `+${digits}`;
  } else if (digits.length === 10) {
    normalized = `+91${digits}`;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    normalized = `+91${digits.slice(1)}`;
  } else if (digits.length === 12 && digits.startsWith('91')) {
    normalized = `+${digits}`;
  } else {
    throw new Error('Use a 10-digit Indian number or an international number with + country code.');
  }

  return { display, normalized };
}

export function customerPhoneSearchPrefix(value: string): string | null {
  const display = value.trim();
  if (!display || !/^\+?[0-9 ()-]+$/.test(display)) return null;
  const digits = display.replace(/\D/g, '');
  if (digits.length < 5) return null;
  if (display.startsWith('+')) return `+${digits}`;
  if (digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (digits.length > 10 && digits.startsWith('91')) return `+${digits}`;
  return `+91${digits}`;
}

export function customerSearchKind(value: string): 'name' | 'phone' {
  return /^\+?[0-9 ()-]+$/.test(value.trim()) ? 'phone' : 'name';
}
