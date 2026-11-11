import { timingSafeEqual } from 'node:crypto';

export function matchesBearerToken(header: string | null, expected: string | undefined) {
  if (!expected) return false;
  const received = /^Bearer\s+(.+)$/i.exec(header ?? '')?.[1] ?? '';
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  return receivedBytes.length === expectedBytes.length && timingSafeEqual(receivedBytes, expectedBytes);
}

export async function readLimitedJson(request: Request, maxBytes: number): Promise<unknown> {
  const contentLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) throw new Error('PAYLOAD_TOO_LARGE');
  if (!request.body) throw new Error('INVALID_JSON');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let raw = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error('PAYLOAD_TOO_LARGE');
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } catch (error) {
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') throw error;
    throw new Error('INVALID_JSON');
  }
  try { return JSON.parse(raw); } catch { throw new Error('INVALID_JSON'); }
}
