import { env } from '../lib/env.js';
import { getJson, ProviderError } from '../lib/http.js';

/**
 * Clima via Open-Meteo (sem chave de API).
 * Local: LOCATION_LAT/LOCATION_LON, ou LOCATION_NAME (geocodificado),
 * ou coordenadas enviadas pelo navegador (geolocalização).
 */

const CODES = [
  [[0], 'clear', 'Céu limpo'],
  [[1], 'clear', 'Predomínio de sol'],
  [[2], 'clouds', 'Parcialmente nublado'],
  [[3], 'clouds', 'Nublado'],
  [[45, 48], 'fog', 'Neblina'],
  [[51, 53, 55, 56, 57], 'drizzle', 'Garoa'],
  [[61, 63, 65, 66, 67], 'rain', 'Chuva'],
  [[80, 81, 82], 'rain', 'Pancadas de chuva'],
  [[71, 73, 75, 77, 85, 86], 'snow', 'Neve'],
  [[95, 96, 99], 'storm', 'Tempestade'],
];

export function describeCode(code) {
  const hit = CODES.find(([codes]) => codes.includes(code));
  return hit ? { category: hit[1], label: hit[2] } : { category: 'clouds', label: 'Tempo instável' };
}

let geocoded = null; // { name, lat, lon, place }

async function resolveLocation(query) {
  const lat = parseFloat(env('LOCATION_LAT'));
  const lon = parseFloat(env('LOCATION_LON'));
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    return { lat, lon, place: env('LOCATION_NAME') || null };
  }
  const name = env('LOCATION_NAME');
  if (name) {
    if (geocoded?.name === name) return geocoded;
    const url = `https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name, count: '1', language: 'pt' })}`;
    const json = await getJson(url);
    const hit = json?.results?.[0];
    if (!hit) throw new ProviderError('not_found', `Não encontrei o local "${name}". Tente outro nome ou use latitude/longitude.`);
    geocoded = { name, lat: hit.latitude, lon: hit.longitude, place: hit.name };
    return geocoded;
  }
  const qlat = parseFloat(query?.lat);
  const qlon = parseFloat(query?.lon);
  if (Number.isFinite(qlat) && Number.isFinite(qlon) && Math.abs(qlat) <= 90 && Math.abs(qlon) <= 180) {
    return { lat: Math.round(qlat * 100) / 100, lon: Math.round(qlon * 100) / 100, place: null };
  }
  return null;
}

export function weatherConfigured() {
  return Boolean(env('LOCATION_NAME') || (env('LOCATION_LAT') && env('LOCATION_LON')));
}

export async function fetchWeather(query) {
  const loc = await resolveLocation(query);
  if (!loc) throw new ProviderError('not_configured', 'Local não definido.');
  const params = new URLSearchParams({
    latitude: String(loc.lat),
    longitude: String(loc.lon),
    current: 'temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,precipitation',
    daily: 'temperature_2m_max,temperature_2m_min,sunrise,sunset',
    timezone: 'auto',
    forecast_days: '1',
  });
  const j = await getJson(`https://api.open-meteo.com/v1/forecast?${params}`);
  const c = j?.current;
  if (!c) throw new ProviderError('parse', 'Resposta inesperada do serviço de clima.');
  const { category, label } = describeCode(c.weather_code);
  return {
    place: loc.place,
    key: `${loc.lat},${loc.lon}`,
    temperature: Math.round(c.temperature_2m),
    feelsLike: Math.round(c.apparent_temperature),
    code: c.weather_code,
    category,
    label,
    isDay: c.is_day === 1,
    wind: Math.round(c.wind_speed_10m),
    precipitation: c.precipitation,
    high: Math.round(j.daily?.temperature_2m_max?.[0]),
    low: Math.round(j.daily?.temperature_2m_min?.[0]),
    sunrise: j.daily?.sunrise?.[0] || null,
    sunset: j.daily?.sunset?.[0] || null,
    timezone: j.timezone || null,
  };
}
