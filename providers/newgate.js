// =====================================================================
//  newgate.js — "Newgate" provider (temiz, izlelan bağımsız sürüm)
//  Kaynak : https://izlelan.com/providers/newgate.js mantığının sade portu
//  Tür    : movie + tv (series) — MKV/MP4 direct link aggregator
//
//  AKIŞ:
//   1) TMDB external_ids -> imdbId
//   2) GET {BASE}/config/{b64(UPSTREAM)}/stream/{movie|series}/{imdb}[:S:E].json
//      -> {streams:[{title,url}]}  (Stremio addon formatı)
//   3) title'dan kalite/codec/boyut parse -> description
// =====================================================================

"use strict";

// =====================================================================
// AYARLAR — tüm adresler tek yerde
// =====================================================================
const PROVIDER_ID = "newgate";
const PROVIDER_NAME = "Newgate";

const PROVIDER_DOMAIN = "https://st.111477.xyz";      // proxy (config wrapper)
const UPSTREAM_BASE = "https://a.111477.xyz/";        // Stremio addon backend'i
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

function b64encode(s) {
  try { return btoa(s); } catch {}
  try { if (typeof Buffer !== "undefined") return Buffer.from(s, "utf8").toString("base64"); } catch {}
  return "";
}

// =====================================================================
// TMDB -> IMDB
// =====================================================================
async function tmdbImdbId(tmdbId, mediaType) {
  const t = mediaType === "tv" ? "tv" : "movie";
  for (const key of TMDB_KEYS) {
    const j = await fetchJson(`${TMDB_BASE}/${t}/${tmdbId}/external_ids?api_key=${key}`, {}, 8000);
    if (j && j.imdb_id) return j.imdb_id;
  }
  return "";
}

// =====================================================================
// BAŞLIK PARSE — "(1080p AMZN WEB-DL x265 t3nzin).mkv [a11 1.3 GB]"
// =====================================================================
function parseTitle(title) {
  const t = String(title || "");
  const res = t.match(/\b(2160p|4K|1440p|2K|1080p|720p|480p|360p)\b/i);
  const src = t.match(/\b(WEB[- ]?DL|WEBRip|BluRay|BRRip|BDRip|REMUX|HDTV|DVDRip|CAM|TS|HDTC|HDRip)\b/i);
  const codec = t.match(/\b(x265|h\.?265|HEVC|x264|h\.?264|AV1|XviD)\b/i);
  const size = t.match(/([\d.]+\s*(?:GB|MB))\]/i);
  const ext = t.match(/\.(mkv|mp4|avi|m3u8|webm)\b/i);
  const parts = [];
  if (res) parts.push(res[1].replace(/4K/i, "4K").replace(/2K/i, "2K"));
  if (src) parts.push(src[1]);
  if (codec) {
    let c = codec[1].toUpperCase();
    if (/X265|H\.?265/.test(c)) c = "HEVC";
    else if (/X264|H\.?264/.test(c)) c = "H.264";
    parts.push(c);
  }
  if (size) parts.push(size[1]);
  if (ext) parts.push(ext[1].toUpperCase());
  return {
    quality: res ? res[1] : "Auto",
    format: ext ? ext[1].toLowerCase() : null,
    description: parts.join(" • "),
  };
}

// =====================================================================
// ANA AKIŞ
// =====================================================================
async function newgateGetStreams(id, type, season, episode) {
  const tmdbId = String(id || "").replace(/^tmdb:/i, "");
  if (!/^\d+$/.test(tmdbId)) return [];
  const isTv = /^(tv|series|show|dizi|anime)$/i.test(String(type || ""));
  log(PROVIDER_NAME, "Tarama Başlatıldı -> TMDB: " + tmdbId + ", Tür: " + (isTv ? "tv" : "movie"));
  const imdb = await tmdbImdbId(tmdbId, isTv ? "tv" : "movie");
  if (!imdb) { log(PROVIDER_NAME, "IMDb ID çözülemedi.", "warn"); return []; }

  const stremioType = isTv ? "series" : "movie";
  const contentId = isTv ? imdb + ":" + (season || 1) + ":" + (episode || 1) : imdb;
  const cfg = b64encode(UPSTREAM_BASE);
  const url = PROVIDER_DOMAIN + "/config/" + cfg + "/stream/" + stremioType + "/" + contentId + ".json";
  const j = await fetchJson(url, { "User-Agent": DEFAULT_UA, Accept: "application/json" }, 9000);
  if (!j || !Array.isArray(j.streams) || j.streams.length === 0) {
    log(PROVIDER_NAME, "Kaynak bulunamadı.", "warn");
    return [];
  }
  const headers = { "User-Agent": DEFAULT_UA };
  const seen = new Set();
  const out = [];
  for (const s of j.streams) {
    const u = String(s && s.url || "").trim();
    if (!/^https?:\/\//i.test(u) || seen.has(u)) continue;
    seen.add(u);
    const p = parseTitle(s.title || s.name || "");
    const entry = {
      name: PROVIDER_NAME,
      title: PROVIDER_NAME,
      description: p.description || p.quality,
      url: u,
      quality: p.quality,
      headers,
    };
    if (p.format) entry.format = p.format;
    if (s.name && s.name !== s.title) entry.subServer = s.name;
    out.push(entry);
  }
  log(PROVIDER_NAME, "TAMAMLANDI: " + out.length + " akış hazırlandı.");
  return out;
}

// Nuvio yüzeyi
if (typeof globalThis !== "undefined") globalThis.getStreams = newgateGetStreams;
if (typeof global !== "undefined") global.getStreams = newgateGetStreams;
if (typeof window !== "undefined") window.getStreams = newgateGetStreams;
if (typeof module !== "undefined" && module.exports) module.exports.getStreams = newgateGetStreams;
