// =====================================================================
//  hancock.js — "Hancock" provider (temiz, izlelan bağımsız sürüm)
//  Kaynak : https://izlelan.com/providers/hancock.js mantığının sade portu
//  Tür    : movie + tv — movenerds.space akış aggregatörü (m3u8/mp4)
//
//  AKIŞ:
//   1) TMDB: /3/{movie|tv}/{id}?language=en-US -> title/year/lang
//   2) GET {API}/api/stream?tmdbId=&type=&title=&language=en&year=&season=&episode=
//      -> {primarySources:[], allProviders:{name:[src]}, subtitles:[]}
//   3) İlk 6 adayı probe et (HLS: manifest #EXTM3U kontrolü + RESOLUTION/
//      BANDWIDTH; mp4: Range 0-31, html/json reddet), host başına 1, max 4
// =====================================================================

"use strict";

// =====================================================================
// AYARLAR
// =====================================================================
const PROVIDER_ID = "hancock";
const PROVIDER_NAME = "Hancock";

const API_BASE = "https://api.movenerds.space";     // JSON API
const SITE_ORIGIN = "https://movenerds.space";      // Referer/Origin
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
async function fetchText(url, headers = {}, ms = 6000) {
  try {
    const res = await fetch(url, { headers, signal: timeoutSignal(ms) });
    if (!res.ok) return null;
    return await res.text();
  } catch { return null; }
}

// TMDB detay: {title, year, original_language}
async function tmdbDetails(tmdbId, mediaType) {
  const t = mediaType === "tv" ? "tv" : "movie";
  for (const key of TMDB_KEYS) {
    const j = await fetchJson(`${TMDB_BASE}/${t}/${tmdbId}?api_key=${key}&language=en-US`, {}, 8000);
    if (j && (j.title || j.name || j.original_title || j.original_name)) return j;
  }
  return null;
}

// Kalite string -> sayısal çözünürlük
function qualityNum(s) {
  const t = String(s || "");
  if (/\b(?:2160p|4k|uhd)\b/i.test(t)) return 2160;
  if (/\b(?:1440p|2k)\b/i.test(t)) return 1440;
  const m = t.match(/\b(\d{3,4})p\b/i);
  return m ? parseInt(m[1], 10) : 720;
}
function qualityLabel(n) {
  return n >= 2160 ? "4K" : n >= 1440 ? "2K" : n + "p";
}
function bitrateMbps(s) {
  const m = String(s || "").match(/(\d+(?:\.\d+)?)\s*mbps/i);
  return m ? parseFloat(m[1]) || 0 : 0;
}
// upstream host çıkarımı (proxy ?url= destekli)
function upstreamHost(url) {
  try {
    const m = String(url).match(/[?&]url=([^&]+)/i);
    const inner = m ? decodeURIComponent(m[1]) : String(url);
    const h = inner.match(/^https?:\/\/([^/?#]+)/i);
    return h ? h[1].toLowerCase() : inner.slice(0, 60);
  } catch { return String(url).slice(0, 60); }
}
// İngilizce/Türkçe dışı dilleri ele (orijinal st())
function isForeignOnly(src) {
  const s = ((src.id || "") + " " + (src.name || "") + " " + (src.language || "")).toLowerCase();
  if (/\b(?:kkphim|vietsub|vietnamese|hindi|tamil|telugu|french|spanish|german|italian|russian|arabic|indonesian)\b/.test(s)) {
    return !/\b(?:english|turkish|türkçe|multi)\b/.test(s);
  }
  return false;
}

// Basit dil tablosu (altyazı etiketleri)
const LANGS = {
  tr: ["tr", "tur", "Turkish", "Türkçe"], en: ["en", "eng", "English", "İngilizce"],
  pt: ["pt", "por", "Portuguese", "Portekizce"], fr: ["fr", "fre", "French", "Fransızca"],
  de: ["de", "ger", "German", "Almanca"], es: ["es", "spa", "Spanish", "İspanyolca"],
  it: ["it", "ita", "Italian", "İtalyanca"], ru: ["ru", "rus", "Russian", "Rusça"],
  ar: ["ar", "ara", "Arabic", "Arapça"], ja: ["ja", "jpn", "Japanese", "Japonca"],
  ko: ["ko", "kor", "Korean", "Korece"], zh: ["zh", "chi", "Chinese", "Çince"],
  nl: ["nl", "dut", "Dutch", "Hollandaca"], pl: ["pl", "pol", "Polish", "Lehçe"],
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

// Yanıttaki subtitles[] -> Nuvio altyazı dizisi (Türkçe önce)
function mapSubtitles(list, headers) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const s of list) {
    const url = String(s && s.url || "").trim();
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    const langStr = String(s.lang || s.language || "");
    const label = String(s.label || s.language || langStr);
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

// =====================================================================
// ADAY PROBE (orijinal ot())
// =====================================================================
async function probeCandidate(src, siteHeaders, apiBase) {
  const url = String(src && src.url || "").trim();
  if (!/^https?:\/\//i.test(url)) return null;
  const isHls = String(src.type || "").toLowerCase() === "hls" || /\.m3u8(?:[?#]|$)/i.test(url);
  const headers = url.startsWith(apiBase)
    ? siteHeaders
    : { ...siteHeaders, ...(src.headers && typeof src.headers === "object" ? src.headers : {}) };
  let height = 0, bandwidth = 0;
  if (isHls) {
    const text = await fetchText(url, headers, 5000);
    if (!text || !text.includes("#EXTM3U")) return null;
    if (!text.split("\n").some(l => { const t = l.trim(); return t.length > 0 && !t.startsWith("#"); })) return null;
    let m;
    const reR = /RESOLUTION=\d+x(\d+)/gi;
    while ((m = reR.exec(text)) !== null) height = Math.max(height, parseInt(m[1], 10) || 0);
    const reB = /BANDWIDTH=(\d+)/gi;
    while ((m = reB.exec(text)) !== null) bandwidth = Math.max(bandwidth, parseInt(m[1], 10) || 0);
  } else {
    try {
      const res = await fetch(url, { headers: { ...headers, Range: "bytes=0-31" }, signal: timeoutSignal(5000) });
      if (!res.ok && res.status !== 206) return null;
      const ct = String(res.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("text/html") || ct.includes("application/json")) return null;
    } catch { return null; }
  }
  let q = qualityNum(src.quality || src.name || "");
  if (height >= 2100) q = 2160; else if (height >= 1400) q = 1440;
  else if (height >= 1000) q = 1080; else if (height >= 700) q = 720;
  else if (height >= 400) q = 480;
  return {
    url, format: isHls ? "m3u8" : "mp4", headers, source: src,
    qualityNum: q, qualityLabel: qualityLabel(q),
    bitrateMbps: bandwidth > 0 ? bandwidth / 1e6 : bitrateMbps(src.quality || src.name || ""),
    upstreamHost: upstreamHost(url),
  };
}

// =====================================================================
// ANA AKIŞ
// =====================================================================
async function hancockGetStreams(id, type, season, episode) {
  const tmdbId = String(id || "").replace(/^tmdb:/i, "");
  if (!/^\d+$/.test(tmdbId)) return [];
  const isTv = /^(tv|series|show|dizi|anime)$/i.test(String(type || ""));
  const mediaType = isTv ? "tv" : "movie";
  log(PROVIDER_NAME, "Tarama Başlatıldı -> TMDB: " + tmdbId + ", Tür: " + mediaType);
  const details = await tmdbDetails(tmdbId, mediaType);
  const title = String(details && (details.title || details.name || details.original_title || details.original_name) || "").trim();
  if (!title) { log(PROVIDER_NAME, "TMDB başlığı çözülemedi: " + tmdbId, "warn"); return []; }
  // Yerli vizyon filmi filtresi (orijinalde var): TR + 180 günden yeni -> atla
  const dateStr = String(details.release_date || details.first_air_date || "");
  if (!isTv && String(details.original_language || "").toLowerCase() === "tr") {
    const ts = Date.parse(dateStr);
    if (ts > 0 && Date.now() - ts < 15552000000) {
      log(PROVIDER_NAME, "Yeni yerli vizyon filmi atlandı.");
      return [];
    }
  }
  const year = (dateStr.match(/^(\d{4})/) || [])[1] || "";
  const siteHeaders = { "User-Agent": DEFAULT_UA, Referer: SITE_ORIGIN + "/", Origin: SITE_ORIGIN };
  const qs = ["tmdbId=" + encodeURIComponent(tmdbId), "type=" + mediaType,
    "title=" + encodeURIComponent(title), "language=en"];
  if (year) qs.push("year=" + encodeURIComponent(year));
  if (isTv) { qs.push("season=" + (season || 1)); qs.push("episode=" + (episode || 1)); }
  const api = API_BASE + "/api/stream?" + qs.join("&");
  const j = await fetchJson(api, { ...siteHeaders, Accept: "application/json" }, 9000);
  if (!j) { log(PROVIDER_NAME, "API yanıt vermedi.", "warn"); return []; }

  const cand = [];
  const seenUrl = new Set();
  const push = s => {
    const u = String(s && s.url || "").trim();
    if (u && !seenUrl.has(u) && !isForeignOnly(s)) { seenUrl.add(u); cand.push(s); }
  };
  if (Array.isArray(j.primarySources)) j.primarySources.forEach(push);
  if (j.allProviders && typeof j.allProviders === "object") {
    for (const k of Object.keys(j.allProviders)) {
      if (k.toLowerCase() === "kkphim") continue;
      if (Array.isArray(j.allProviders[k])) j.allProviders[k].forEach(push);
    }
  }
  if (!cand.length) { log(PROVIDER_NAME, "Uygun akış kaynağı bulunamadı."); return []; }
  cand.sort((a, b) => {
    const qa = qualityNum(a.quality || a.name || ""), qb = qualityNum(b.quality || b.name || "");
    return qb - qa || bitrateMbps(b.quality || b.name || "") - bitrateMbps(a.quality || a.name || "");
  });
  const probed = (await Promise.all(cand.slice(0, 6).map(s => probeCandidate(s, siteHeaders, API_BASE)))).filter(Boolean);
  if (!probed.length) { log(PROVIDER_NAME, "Doğrulanmış akış bulunamadı."); return []; }
  probed.sort((a, b) => b.qualityNum - a.qualityNum || b.bitrateMbps - a.bitrateMbps);
  const picked = [], hosts = new Set();
  for (const p of probed) {
    if (hosts.has(p.upstreamHost)) continue;
    hosts.add(p.upstreamHost);
    picked.push(p);
    if (picked.length >= 4) break;
  }
  if (picked.length === 1 && probed.length > 1) picked.push(probed.find(p => p.url !== picked[0].url) || probed[1]);
  const subs = mapSubtitles(j.subtitles, siteHeaders);
  const out = picked.map((p, i) => {
    const n = picked.length > 1 ? PROVIDER_NAME + " [" + (i + 1) + "]" : PROVIDER_NAME;
    const desc = p.qualityLabel + (p.bitrateMbps > 0 ? " • " + p.bitrateMbps.toFixed(1) + " Mbps" : "");
    return {
      name: n, title: PROVIDER_NAME, description: "Ses: 🇬🇧\n" + desc,
      url: p.url, quality: "Ses: 🇬🇧\n" + desc,
      format: p.format, headers: p.headers, subtitles: subs,
    };
  });
  log(PROVIDER_NAME, "TAMAMLANDI: " + out.length + " akış hazırlandı.");
  return out;
}

if (typeof globalThis !== "undefined") globalThis.getStreams = hancockGetStreams;
if (typeof global !== "undefined") global.getStreams = hancockGetStreams;
if (typeof window !== "undefined") window.getStreams = hancockGetStreams;
if (typeof module !== "undefined" && module.exports) module.exports.getStreams = hancockGetStreams;
