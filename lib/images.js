// Só capas e pôsteres dos serviços integrados. Evita virar um proxy aberto (SSRF)
// e permite que o navegador leia os pixels da imagem (extração da cor dominante).
const IMAGE_HOSTS = [
  /(^|\.)ltrbxd\.com$/, // Letterboxd
  /(^|\.)tmdb\.org$/,
  /^i\.scdn\.co$/, // Spotify
];

export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

/** Devolve a URL (objeto URL) se for permitida; caso contrário, null. */
export function isAllowedImage(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  return IMAGE_HOSTS.some((re) => re.test(u.hostname)) ? u : null;
}
