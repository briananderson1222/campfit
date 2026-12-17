import { isIP } from 'node:net';

// A match helps someone find the right camp. It never grants permission.
const shared = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'icloud.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'comcast.net',
  'wixsite.com',
  'wordpress.com',
  'google.com',
  'weebly.com',
  'squarespace.com',
  'facebook.com',
]);
export function providerHost(website: string) {
  try {
    const url = new URL(website);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      isIP(url.hostname) ||
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(url.hostname) ||
      /\.(?:localhost|local|internal)$/.test(url.hostname)
    )
      return '';
    return url.hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
export function domainMatches(email: string, website: string) {
  const host = providerHost(website);
  return (
    !!host &&
    !shared.has(host) &&
    /^[^@\s]+@[^@\s]+$/.test(email) &&
    email.split('@')[1].toLowerCase() === host
  );
}

export function newCampMessage(form: FormData) {
  const line = (key: string, limit: number) => {
    const value = form.get(key) ?? '';
    return typeof value === 'string' && value.length <= limit && !/[\p{Cc}\p{Cf}]/u.test(value)
      ? value.trim()
      : null;
  };
  const org = line('organization', 150),
    camp = line('camp', 150),
    city = line('city', 100),
    website = line('website', 1000);
  const season = line('season', 200),
    hours = line('hours', 300),
    notes = form.get('notes') ?? '';
  if (
    !org ||
    !camp ||
    !city ||
    !season ||
    !website ||
    !providerHost(website) ||
    !/^https:\/\/[^\s?#\\]+$/i.test(website) ||
    hours === null ||
    typeof notes !== 'string' ||
    notes.length > 900 ||
    notes.includes('\0') ||
    form.get('confirm') !== 'on'
  )
    return null;
  return [
    'New camp request',
    `Organization · ${org}`,
    `Camp · ${camp}`,
    `City · ${city}`,
    `Website · ${website}`,
    `Season and dates · ${season}`,
    hours && `Hours and aftercare · ${hours}`,
    notes.trim() && `Provider notes\n${notes.trim()}`,
  ]
    .filter(Boolean)
    .join('\n');
}
