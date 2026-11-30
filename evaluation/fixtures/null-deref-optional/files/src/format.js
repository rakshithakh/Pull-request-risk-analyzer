export function formatCity(user) {
  const city = user.address?.city.toLowerCase();
  return city || 'unknown';
}
