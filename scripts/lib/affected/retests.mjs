const sha = /^[0-9a-f]{40}$/;

export function verifiedHead(info) {
  if (info?.compared === true && ['passed', 'covered', 'incomplete'].includes(info.reportStatus) &&
      info.heads?.length === 1 && sha.test(info.heads[0]) && Array.isArray(info.failures)) return info.heads[0];
}
