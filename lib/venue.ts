type Venue = { city?: string | null; neighborhood?: string | null };

// A legacy city can be the directory default. An explicit warning from
// the source takes precedence over that default.
export function venueCity(camp: Venue) {
  const city = camp.city?.trim() ?? '';
  return city && camp.neighborhood?.toLowerCase().includes('outside of ' + city.toLowerCase()) ? '' : city;
}

export function venueLabel(camp: Venue) {
  const city = venueCity(camp);
  const district = camp.neighborhood?.trim();
  return [city, district?.toLowerCase() === city.toLowerCase() ? '' : district].filter(Boolean).join(' · ');
}

export function venueCities(camps: Venue[]) {
  return [...new Set(camps.map(venueCity).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en'));
}

export function requestedCity(camps: Venue[], requested?: string | string[]) {
  if (typeof requested !== 'string') return;
  return venueCities(camps).find((city) => city.toLowerCase() === requested.trim().toLowerCase());
}
