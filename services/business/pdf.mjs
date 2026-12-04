import { createHash } from 'node:crypto';

// Basic format checks accompany the size and digest bound to the upload authorization.
export function matchesPdf(bytes, { size, sha256 }) {
  return bytes.length === size &&
    /^%PDF-[12]\.\d/.test(bytes.subarray(0, 8).toString('ascii')) &&
    bytes.subarray(-1024).includes(Buffer.from('%%EOF')) &&
    createHash('sha256').update(bytes).digest('base64') === sha256;
}
