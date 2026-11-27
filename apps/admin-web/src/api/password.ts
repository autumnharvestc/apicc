/** Keep the password bytes unchanged; bcrypt accepts at most 72 UTF-8 bytes. */
export function validNewPassword(value: string): boolean {
  return value.length >= 8 && value.trim().length > 0 && new TextEncoder().encode(value).byteLength <= 72;
}
