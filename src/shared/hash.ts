/**
 * What a save's clash check compares (spec section 16): a hash of `text` with every line break read
 * as `\n`, as the Editor reads them. The renderer sends it for the text it last read or wrote, so a
 * save carries the Note once; main hashes the file on disk the same way.
 */
export async function textHash(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text.replace(/\r\n?/g, '\n'));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
  let binary = '';
  for (const byte of digest) binary += String.fromCharCode(byte);
  return btoa(binary);
}
