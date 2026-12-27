// Operator configuration only. Never log the list or put requester details here.
export function sourceHolds(value = process.env.CAMPFIT_PAUSED_HOSTS ?? '') {
  if (value === '') return [];
  const hosts = value.split(',').map(x => x.trim().toLowerCase().replace(/\.$/, ''));
  if (hosts.some(host => host.length > 253 || !host.includes('.') ||
    host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))) {
    throw new Error('Invalid source pause configuration. Use comma-separated hostnames.');
  }
  return hosts;
}

export function pausedHost(hostname: string, holds = sourceHolds()) {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  return holds.some(name => name === host || host.endsWith('.' + name));
}

export function sourcePaused(url: string, holds = sourceHolds()) {
  // Leave URL errors to the existing URL policy when there are no holds.
  return holds.length > 0 && (!URL.canParse(url) || pausedHost(new URL(url).hostname, holds));
}
