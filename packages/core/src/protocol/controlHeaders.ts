/** Both product prefixes are reserved, including in requests using an enterprise protocol. */
export function isControlHeader(name: string): boolean {
  return /^x-(?:apitern|apicc)-/i.test(name.trim());
}

const credential = /x-(?:apitern|apicc)-(?:session|csrf|gateway|call|signature|(?:source-)?token|(?:mock|share|collaboration)-key)/;
const privateName = new RegExp("^" + credential.source + "$", "i");

/** Only control credentials need masking. Protocol operation names and business fields stay readable. */
export function isPrivateControlHeader(name: string): boolean {
  return privateName.test(name.trim());
}

const assignment = new RegExp(String.raw`(\b${credential.source}["']?[ \t]*[:=][ \t]*)(?:(["'])(?:\\.|(?!\2)[^\\\r\n])*\2|[^\r\n]+)`, "gi");
export function maskControlHeaderText(value: string, mask: string): string {
  return value.replace(assignment, (_match, field: string, quote = "") => field + quote + mask + quote);
}
