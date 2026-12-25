// =====================================================================
//  marco.js — "Marco" provider (temiz, izlelan bağımsız sürüm)
//  Kaynak : https://izlelan.com/providers/marco.js mantığının sade portu
//  Tür    : movie + tv — bikiniflix.xyz kaynak API'si (tek HLS + captions)
//
//  AKIŞ:
//   1) TMDB: /3/{movie|tv}/{id}?language=en-US -> title/year/imdb
//   2) GET {MEDIA}/source1/movie/{tmdb}  veya  /source1/tv/{tmdb}/{s}/{e}
//        ?title=&year=&imdb=
//      -> {url, encoded, captions[]}
//   3) url'deki HLS manifesti indir, #EXTM3U doğrula, RESOLUTION'dan kalite
// =====================================================================

"use strict";

// =====================================================================
// AYARLAR
// =====================================================================
const PROVIDER_ID = "marco";
const PROVIDER_NAME = "Marco";

const MEDIA_BASE = "https://media.bikiniflix.xyz";    // kaynak API hostu
const SITE_ORIGIN = "https://bikiniflix.xyz";       // Referer/Origin
const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const TMDB_BASE = "https://api.themoviedb.org/3";
const TMDB_KEYS = [
  "a2f888b27315e62e471b2d587048f32e",
  "68e0946951e2030924a20568cb0b059f",
  "246ec6ff0e3776edfceae828f66dd2ba",
  "1865f43a0549ca50d341dd9ab8b29f49",
];

// =====================================================================
// YARDIMCILAR
// =====================================================================
function timeoutSignal(ms) {
  if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) return AbortSignal.timeout(ms);
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}
function log(name, msg, level = "info") {
  const tag = "[" + name + "]";
  if (level === "error") console.error(tag, msg);
  else if (level === "warn") console.warn(tag, msg);
  else console.log(tag, msg);
}
async function fetchJson(url, headers = {}, ms = 10000) {
  try {
    const res = await fetch(url, { headers, signal: timeoutSignal(ms) });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}
async function fetchText(url, headers = {}, ms = 6000) {
  try {
    const res = await fetch(url, { headers, signal: timeoutSignal(ms) });
    if (!res.ok) return null;
    return await res.text();
  } catch { return null; }
}

async function tmdbDetails(tmdbId, mediaType) {
  const t = mediaType === "tv" ? "tv" : "movie";
  for (const key of TMDB_KEYS) {
    const j = await fetchJson(`${TMDB_BASE}/${t}/${tmdbId}?api_key=${key}&language=en-US`, {}, 8000);
    if (j && (j.title || j.name)) return j;
  }
  return null;
}
async function tmdbImdbId(tmdbId, mediaType) {
  const t = mediaType === "tv" ? "tv" : "movie";
  for (const key of TMDB_KEYS) {
    const j = await fetchJson(`${TMDB_BASE}/${t}/${tmdbId}/external_ids?api_key=${key}`, {}, 8000);
    if (j && j.imdb_id) return j.imdb_id;
  }
  return "";
}

// Göreli/protocol-relative URL'yi mutlak yap (orijinal Ee())
function resolveUrl(u, base) {
  const s = String(u || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith("//")) return "https:" + s;
  if (s.startsWith("/")) return base + s;
  return base + "/" + s;
}

const LANGS = {
  tr: ["tr", "tur", "Turkish", "Türkçe"], en: ["en", "eng", "English", "İngilizce"],
  pt: ["pt", "por", "Portuguese", "Portekizce"], fr: ["fr", "fre", "French", "Fransızca"],
  de: ["de", "ger", "German", "Almanca"], es: ["es", "spa", "Spanish", "İspanyolca"],
  it: ["it", "ita", "Italian", "İtalyanca"], ru: ["ru", "rus", "Russian", "Rusça"],
  ar: ["ar", "ara", "Arabic", "Arapça"], ja: ["ja", "jpn", "Japanese", "Japonca"],
  ko: ["ko", "kor", "Korean", "Korece"], zh: ["zh", "chi", "Chinese", "Çince"],
};
function langInfo(langStr, labelStr) {
  const raw = String(langStr || labelStr || "").toLowerCase().trim();
  const key = raw.replace(/forced|[^a-zçğıöşü]/g, "").slice(0, 12);
  for (const code2 in LANGS) {
    const [c2, iso3, eng, tr] = LANGS[code2];
    if (key === c2 || key === iso3 || key === eng.toLowerCase() || key === tr.toLowerCase()) {
      return { code: c2, iso3, language: eng, name: tr };
    }
  }
  const c2 = key.slice(0, 2) || "en";
  return { code: c2, iso3: c2, language: labelStr || langStr || c2, name: labelStr || langStr || c2 };
}

// captions[] -> Nuvio altyazı dizisi (orijinal ln())
function mapCaptions(captions, base, headers) {
  if (!Array.isArray(captions)) return [];
  const seen = new Set();
  const out = [];
  for (const c of captions) {
    const url = resolveUrl(c && c.url, base);
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    const langStr = String(c.language || "").trim();
    const label = String(c.label || langStr).trim();
    const forced = /forced/i.test(langStr + " " + label);
    const li = langInfo(langStr, label);
    out.push({
      id: String(out.length), url,
      lang: li.code, langCode: li.iso3, language: li.language,
      name: li.name, label: li.name, title: li.name,
      isForced: forced,
      type: /\.srt(?:[?#]|$)/i.test(url) ? "srt" : "vtt",
      headers,
    });
  }
  out.sort((a, b) => {
    const rank = x => (x.lang === "tr" ? 0 : x.lang === "en" ? 1 : 2);
    return rank(a) - rank(b) || (a.isForced ? 1 : 0) - (b.isForced ? 1 : 0);
  });
  return out;
}

// m3u8 metninden en yüksek çözünürlük
function manifestQuality(text) {
  let h = 0, m;
  const re = /RESOLUTION=\d+x(\d+)/gi;
  while ((m = re.exec(text)) !== null) h = Math.max(h, parseInt(m[1], 10) || 0);
  return h >= 2100 ? "4K" : h >= 1400 ? "2K" : h >= 700 ? h + "p" : h >= 400 ? h + "p" : "1080p";
}

// =====================================================================
// ANA AKIŞ
// =====================================================================
async function marcoGetStreams(id, type, season, episode) {
  const tmdbId = String(id || "").replace(/^tmdb:/i, "");
  if (!/^\d+$/.test(tmdbId)) return [];
  const isTv = /^(tv|series|show|dizi|anime)$/i.test(String(type || ""));
  const mediaType = isTv ? "tv" : "movie";
  log(PROVIDER_NAME, "Tarama Başlatıldı -> TMDB: " + tmdbId + ", Tür: " + mediaType);

  const headers = { "User-Agent": DEFAULT_UA, Referer: SITE_ORIGIN + "/", Origin: SITE_ORIGIN };
  const details = await tmdbDetails(tmdbId, mediaType);
  const title = String(details && (details.title || details.name || details.original_title || details.original_name) || "").trim();
  const year = (String(details && (details.release_date || details.first_air_date) || "").match(/^(\d{4})/) || [])[1] || "";
  const imdb = (details && details.imdb_id) || await tmdbImdbId(tmdbId, mediaType);

  const path = isTv
    ? "/source1/tv/" + encodeURIComponent(tmdbId) + "/" + (season || 1) + "/" + (episode || 1)
    : "/source1/movie/" + encodeURIComponent(tmdbId);
  const qs = [];
  if (title) qs.push("title=" + encodeURIComponent(title));
  if (year) qs.push("year=" + encodeURIComponent(year));
  if (imdb) qs.push("imdb=" + encodeURIComponent(imdb));
  const api = MEDIA_BASE + path + (qs.length ? "?" + qs.join("&") : "");
  log(PROVIDER_NAME, "Kaynak sorgulanıyor (" + tmdbId + ")...");
  const j = await fetchJson(api, { ...headers, Accept: "application/json, */*; q=0.8" }, 10000);
  if (!j || !j.url) { log(PROVIDER_NAME, "Akış bağlantısı bulunamadı.", "warn"); return []; }
  if (j.encoded && String(j.encoded).toLowerCase() !== "none") {
    log(PROVIDER_NAME, "Desteklenmeyen akış kodlaması atlandı: " + j.encoded, "warn");
    return [];
  }
  const hlsUrl = resolveUrl(j.url, MEDIA_BASE);
  if (!hlsUrl) return [];
  const manifest = await fetchText(hlsUrl, headers, 6000);
  if (!manifest || !manifest.includes("#EXTM3U")) {
    log(PROVIDER_NAME, "Geçersiz HLS manifest içeriği.", "warn");
    return [];
  }
  const quality = manifestQuality(manifest);
  const subs = mapCaptions(j.captions, MEDIA_BASE, headers);
  log(PROVIDER_NAME, "TAMAMLANDI: 1 akış (" + quality + ", " + subs.length + " altyazı).");
  return [{
    name: PROVIDER_NAME, title: PROVIDER_NAME,
    description: quality,
    url: hlsUrl, quality, format: "m3u8",
    headers, subtitles: subs,
  }];
}

if (typeof globalThis !== "undefined") globalThis.getStreams = marcoGetStreams;
if (typeof global !== "undefined") global.getStreams = marcoGetStreams;
if (typeof window !== "undefined") window.getStreams = marcoGetStreams;
if (typeof module !== "undefined" && module.exports) module.exports.getStreams = marcoGetStreams;
