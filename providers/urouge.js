// =====================================================================
//  urouge.js — "Urouge" provider (temiz, izlelan bağımsız sürüm)
//  Kaynak : https://izlelan.com/providers/urouge.js mantığının sade portu
//  Tür    : movie + tv — lmscript.xyz JSON API (m3u8 mp4 proxy'leri)
//
//  AKIŞ:
//   1) TMDB external_ids -> imdbId
//   2) film : GET {BASE}/v1/movies?filters%5Bq%5D={imdb}&fields=...,streams&expand=streams
//      dizi : GET {BASE}/v1/shows?filters%5Bq%5D={imdb}&fields=...,episodes.*&expand=episodes.streams
//      -> items[].streams {480p,720p,1080p} / items[].episodes[].streams
//   3) En yüksek kalite URL'si döner (HLS)
// =====================================================================

"use strict";

// =====================================================================
// AYARLAR
// =====================================================================
const PROVIDER_ID = "urouge";
const PROVIDER_NAME = "Urouge";

const PROVIDER_DOMAIN = "https://lmscript.xyz";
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
async function fetchJson(url, headers = {}, ms = 9000) {
  try {
    const res = await fetch(url, { headers, signal: timeoutSignal(ms) });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

async function tmdbImdbId(tmdbId, mediaType) {
  const t = mediaType === "tv" ? "tv" : "movie";
  for (const key of TMDB_KEYS) {
    const j = await fetchJson(`${TMDB_BASE}/${t}/${tmdbId}/external_ids?api_key=${key}`, {}, 8000);
    if (j && j.imdb_id) return j.imdb_id;
  }
  return "";
}

// "1080p" -> 1080 sıralama için; en iyi kalite anahtarını seç
function pickBestStream(streams) {
  if (!streams || typeof streams !== "object") return null;
  const keys = Object.keys(streams).filter(k => /^https?:\/\//i.test(String(streams[k] || "")));
  if (!keys.length) return null;
  keys.sort((a, b) => (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0));
  return { quality: keys[0], url: streams[keys[0]] };
}

// =====================================================================
// ANA AKIŞ
// =====================================================================
async function urougeGetStreams(id, type, season, episode) {
  const tmdbId = String(id || "").replace(/^tmdb:/i, "");
  if (!/^\d+$/.test(tmdbId)) return [];
  const isTv = /^(tv|series|show|dizi|anime)$/i.test(String(type || ""));
  log(PROVIDER_NAME, "Tarama Başlatıldı -> TMDB: " + tmdbId + ", Tür: " + (isTv ? "tv" : "movie"));
  const imdb = await tmdbImdbId(tmdbId, isTv ? "tv" : "movie");
  if (!imdb) { log(PROVIDER_NAME, "IMDb ID çözülemedi.", "warn"); return []; }

  const headers = { "User-Agent": DEFAULT_UA, Accept: "application/json" };
  const base = PROVIDER_DOMAIN.replace(/\/+$/, "");
  let best = null;
  if (isTv) {
    const u = base + "/v1/shows?filters%5Bq%5D=" + encodeURIComponent(imdb) +
      "&fields=id_show,title,imdb_id,tmdb_id,episodes.season,episodes.episode,episodes.streams&expand=episodes.streams";
    const j = await fetchJson(u, headers, 9000);
    const items = j && Array.isArray(j.items) ? j.items : [];
    const item = items.find(x => x.imdb_id === imdb || String(x.imdb_id || "").replace(/^tt/, "") === imdb.replace(/^tt/, "")) || items[0];
    const eps = item && Array.isArray(item.episodes) ? item.episodes : [];
    const ep = eps.find(x => Number(x.season) === Number(season || 1) && Number(x.episode) === Number(episode || 1));
    best = ep && pickBestStream(ep.streams);
  } else {
    const u = base + "/v1/movies?filters%5Bq%5D=" + encodeURIComponent(imdb) +
      "&fields=id_movie,title,imdb_id,tmdb_id,streams&expand=streams";
    const j = await fetchJson(u, headers, 9000);
    const items = j && Array.isArray(j.items) ? j.items : [];
    const item = items.find(x => String(x.imdb_id || "").replace(/^tt/, "") === imdb.replace(/^tt/, "")) || items[0];
    best = item && pickBestStream(item.streams);
  }
  if (!best) { log(PROVIDER_NAME, "Kaynak bulunamadı.", "warn"); return []; }
  log(PROVIDER_NAME, "TAMAMLANDI: " + best.quality);
  return [{
    name: PROVIDER_NAME,
    title: PROVIDER_NAME,
    description: "Ses: Orijinal\n" + best.quality,
    url: best.url,
    quality: "Ses: Orijinal\n" + best.quality,
    format: "m3u8",
    type: "hls",
    headers: { "User-Agent": DEFAULT_UA },
  }];
}

if (typeof globalThis !== "undefined") globalThis.getStreams = urougeGetStreams;
if (typeof global !== "undefined") global.getStreams = urougeGetStreams;
if (typeof window !== "undefined") window.getStreams = urougeGetStreams;
if (typeof module !== "undefined" && module.exports) module.exports.getStreams = urougeGetStreams;
