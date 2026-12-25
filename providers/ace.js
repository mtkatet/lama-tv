// =====================================================================
//  ace.js — izlelan "ace" provider'ının temiz, bağımsız portu (lama-tv)
//  Üretim: build/src_ace.js — elle düzenlemeyin
// =====================================================================

"use strict";

const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// =====================================================================
//  ORTAK YARDIMCILAR (tüm izlelan provider portlarında aynı)
// =====================================================================

function timeoutSignal(ms) {
  if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) return AbortSignal.timeout(ms);
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}
function plog(name, msg, level = "info") {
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
async function fetchStatus(url, headers = {}, ms = 6000) {
  try {
    const res = await fetch(url, { headers, signal: timeoutSignal(ms) });
    return res.status;
  } catch { return 0; }
}
function resolveUrl(u, base) {
  const s = String(u || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith("//")) return "https:" + s;
  const b = String(base || "").replace(/\/+$/, "");
  if (s.startsWith("/")) return b + s;
  return b + "/" + s;
}
function originOf(u, fallback = "") {
  const m = String(u || "").match(/^(https?:\/\/[^/?#]+)/i);
  return m ? m[1] : fallback;
}

// ---- TMDB ----------------------------------------------------------------
const TMDB_BASE = "https://api.themoviedb.org/3";
const TMDB_KEYS = [
  "a2f888b27315e62e471b2d587048f32e",
  "68e0946951e2030924a20568cb0b059f",
  "246ec6ff0e3776edfceae828f66dd2ba",
  "1865f43a0549ca50d341dd9ab8b29f49",
];
async function tmdbJson(path) {
  const sep = path.includes("?") ? "&" : "?";
  for (const key of TMDB_KEYS) {
    const j = await fetchJson(TMDB_BASE + path + sep + "api_key=" + key, {}, 8000);
    if (j && !j.success === false || j && j.success !== false) return j;
  }
  return null;
}
// {title, originalTitle, titles[], year, imdbId, originalLanguage, originCountry[], posterHash[], cast[]}
async function tmdbMeta(tmdbId, mediaType) {
  const t = mediaType === "tv" ? "tv" : "movie";
  const j = await tmdbJson(`/${t}/${tmdbId}?language=tr-TR&append_to_response=external_ids,images,alternative_titles,credits&include_image_language=tr,en,null`);
  if (!j) return null;
  const titles = [];
  const push = s => { s = String(s || "").trim(); if (s && !titles.includes(s)) titles.push(s); };
  push(j.title); push(j.name); push(j.original_title); push(j.original_name);
  const alt = (j.alternative_titles && (j.alternative_titles.titles || j.alternative_titles.results)) || [];
  for (const a of alt) push(a.title);
  const posters = [];
  const addP = p => { p = String(p || ""); if (p) posters.push(p.replace(/^\/|\.[a-zA-Z0-9]+$/g, "").toLowerCase()); };
  addP(j.poster_path); addP(j.backdrop_path);
  for (const p of (j.images && j.images.posters) || []) addP(p && p.file_path);
  for (const p of (j.images && j.images.backdrops) || []) addP(p && p.file_path);
  const dateStr = String(j.release_date || j.first_air_date || "");
  const cast = ((j.credits && j.credits.cast) || []).slice(0, 8).map(c => c.name).filter(Boolean);
  let imdb = j.imdb_id || (j.external_ids && j.external_ids.imdb_id) || "";
  if (!imdb) {
    const x = await tmdbJson(`/${t}/${tmdbId}/external_ids`);
    imdb = x && x.imdb_id || "";
  }
  return {
    title: titles[0] || "", originalTitle: titles[1] || titles[0] || "",
    titles, year: (dateStr.match(/^(\d{4})/) || [])[1] || "",
    imdbId: imdb, originalLanguage: String(j.original_language || "").toLowerCase(),
    originCountry: j.origin_country || j.production_countries?.map(c => c.iso_3166_1) || [],
    posterHashes: [...new Set(posters)], cast,
    isYerli: (j.origin_country || []).includes("TR") || String(j.original_language || "").toLowerCase() === "tr",
  };
}
async function tmdbImdbId(tmdbId, mediaType) {
  const t = mediaType === "tv" ? "tv" : "movie";
  const j = await tmdbJson(`/${t}/${tmdbId}/external_ids`);
  return (j && j.imdb_id) || "";
}

// ---- slug / dil -----------------------------------------------------------
const TR_MAP = { "ç": "c", "ğ": "g", "ı": "i", "İ": "i", "ö": "o", "ş": "s", "ü": "u", "â": "a", "î": "i", "û": "u" };
function slugify(s) {
  return String(s || "").toLowerCase().replace(/[çğıöşüâîûÇĞIİÖŞÜÂÎÛ]/g, c => TR_MAP[c] || c)
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
const LANGS = {
  tr: ["tr", "tur", "Turkish", "Türkçe"], en: ["en", "eng", "English", "İngilizce"],
  pt: ["pt", "por", "Portuguese", "Portekizce"], fr: ["fr", "fre", "French", "Fransızca"],
  de: ["de", "ger", "German", "Almanca"], es: ["es", "spa", "Spanish", "İspanyolca"],
  it: ["it", "ita", "Italian", "İtalyanca"], ru: ["ru", "rus", "Russian", "Rusça"],
  ar: ["ar", "ara", "Arabic", "Arapça"], ja: ["ja", "jpn", "Japanese", "Japonca"],
  ko: ["ko", "kor", "Korean", "Korece"], zh: ["zh", "chi", "Chinese", "Çince"],
  nl: ["nl", "dut", "Dutch", "Hollandaca"], pl: ["pl", "pol", "Polish", "Lehçe"],
  bg: ["bg", "bul", "Bulgarian", "Bulgarca"], hi: ["hi", "hin", "Hindi", "Hintçe"],
  id: ["id", "ind", "Indonesian", "Endonezce"], uk: ["uk", "ukr", "Ukrainian", "Ukraynaca"],
  fa: ["fa", "per", "Persian", "Farsça"], th: ["th", "tha", "Thai", "Tayca"],
  vi: ["vi", "vie", "Vietnamese", "Vietnamca"], ro: ["ro", "rum", "Romanian", "Rumence"],
  el: ["el", "gre", "Greek", "Yunanca"], hu: ["hu", "hun", "Hungarian", "Macarca"],
  cs: ["cs", "cze", "Czech", "Çekçe"], sv: ["sv", "swe", "Swedish", "İsveççe"],
  da: ["da", "dan", "Danish", "Danca"], fi: ["fi", "fin", "Finnish", "Fince"],
  no: ["no", "nor", "Norwegian", "Norveççe"], he: ["he", "heb", "Hebrew", "İbranice"],
};
function langInfo(langStr, labelStr) {
  const raw = String(langStr || labelStr || "").toLowerCase().trim();
  const key = raw.replace(/forced|zorunlu|[^a-zçğıöşü]/g, "").slice(0, 12);
  for (const code2 in LANGS) {
    const [c2, iso3, eng, tr] = LANGS[code2];
    if (key === c2 || key === iso3 || key === eng.toLowerCase() || key === tr.toLowerCase()) {
      return { code: c2, iso3, language: eng, name: tr };
    }
  }
  const c2 = /^[a-z]{2}$/.test(key) ? key : "un";
  return { code: c2, iso3: c2 === "un" ? "und" : c2, language: (labelStr || langStr || "UND").trim() || "UND", name: (labelStr || langStr || "UND").trim() || "UND" };
}
const FLAGS = {
  tr: "🇹🇷", en: "🇬🇧", pt: "🇵🇹", fr: "🇫🇷", de: "🇩🇪", es: "🇪🇸", it: "🇮🇹",
  ru: "🇷🇺", ar: "🇸🇦", ja: "🇯🇵", ko: "🇰🇷", zh: "🇨🇳", nl: "🇳🇱", pl: "🇵🇱",
  bg: "🇧🇬", hi: "🇮🇳", id: "🇮🇩", uk: "🇺🇦", fa: "🇮🇷", th: "🇹🇭", vi: "🇻🇳",
  ro: "🇷🇴", el: "🇬🇷", hu: "🇭🇺", cs: "🇨🇿", sv: "🇸🇪", da: "🇩🇰", fi: "🇫🇮",
  no: "🇳🇴", he: "🇮🇱",
};
const flagOf = code => FLAGS[String(code || "").toLowerCase()] || "🏳️";

// izlelan'daki altyazı sırası: tr > en > diğer; forced sonda
function sortSubs(list) {
  const rank = s => (s.lang === "tr" ? 0 : s.lang === "en" ? 1 : 2);
  return list.slice().sort((a, b) => rank(a) - rank(b) || (a.isForced ? 1 : 0) - (b.isForced ? 1 : 0));
}
function makeSub(o) {
  // {url, langStr, label, isForced, type, headers}
  const li = langInfo(o.langStr, o.label);
  const forced = o.isForced != null ? o.isForced : /forced|zorunlu/i.test(String(o.langStr || "") + " " + String(o.label || ""));
  return {
    id: "", url: o.url, lang: li.code, langCode: li.iso3, language: li.language,
    name: li.name, label: li.name, title: li.name, isForced: forced,
    type: o.type || (/\.srt(?:[?#]|$)/i.test(o.url) ? "srt" : "vtt"),
    headers: o.headers,
  };
}
function finalizeSubs(subs) {
  const seen = new Set();
  const out = [];
  for (const s of subs) {
    if (!s || !s.url || seen.has(s.url)) continue;
    seen.add(s.url);
    s.id = String(out.length);
    out.push(s);
  }
  return sortSubs(out);
}

// ---- m3u8 inspection (izlelan Ae()/Ne() benzeri) ---------------------------
// Döner: {quality, codec, mbps, audioCodec, audioFlags[], subLangs[], isDublaj, isAltyazi}
function inspectM3u8(text, url) {
  const res = { quality: "", codec: "", mbps: 0, audioCodec: "", audioFlags: [], subLangs: [], isDublaj: false, isAltyazi: false };
  if (!text || !text.includes("#EXTM3U")) return res;
  let h = 0, bw = 0;
  let m;
  const reR = /RESOLUTION=\d+x(\d+)/gi;
  while ((m = reR.exec(text)) !== null) h = Math.max(h, parseInt(m[1], 10) || 0);
  const reB = /BANDWIDTH=(\d+)/gi;
  while ((m = reB.exec(text)) !== null) bw = Math.max(bw, parseInt(m[1], 10) || 0);
  res.quality = h >= 2100 ? "4K" : h >= 1400 ? "2K" : h >= 400 ? h + "p" : "";
  res.mbps = bw > 0 ? Math.round(bw / 1e5) / 10 : 0;
  const codecM = text.match(/CODECS="([^"]+)"/i);
  if (codecM) {
    const cs = codecM[1].toLowerCase();
    if (/hvc1|hev1|h\.?265/.test(cs)) res.codec = "HEVC";
    else if (/av01/.test(cs)) res.codec = "AV1";
    else if (/vp09|vp9/.test(cs)) res.codec = "VP9";
    else if (/avc1|avc3|h\.?264/.test(cs)) res.codec = "H.264";
    if (/mp4a\.40\.2/.test(cs)) res.audioCodec = "AAC";
    else if (/mp4a/.test(cs)) res.audioCodec = "AAC 2.0";
    else if (/ec-3/.test(cs)) res.audioCodec = "E-AC3";
    else if (/ac-3/.test(cs)) res.audioCodec = "AC-3";
    else if (/opus/.test(cs)) res.audioCodec = "OPUS";
    else if (/mp3/.test(cs)) res.audioCodec = "MP3";
  }
  // AUDIO / SUBTITLES renditions
  const audLangs = [], subLangs = [];
  const reM = /#EXT-X-MEDIA:[^\n]+/gi;
  while ((m = reM.exec(text)) !== null) {
    const line = m[0];
    const lm = line.match(/LANGUAGE="([a-zA-Z-]+)"/i);
    const code = lm ? langInfo(lm[1]).code : "";
    if (/TYPE=AUDIO/i.test(line)) { if (code && !audLangs.includes(code)) audLangs.push(code); }
    if (/TYPE=SUBTITLES/i.test(line)) { if (code && !subLangs.includes(code)) subLangs.push(code); }
  }
  res.audioFlags = audLangs;
  res.subLangs = subLangs;
  res.isDublaj = audLangs.includes("tr");
  res.isAltyazi = subLangs.length > 0;
  if (!res.codec && /\.mp4(?:[?#]|$)/i.test(url || "")) res.codec = "H.264";
  return res;
}

// izlelan description formatı:
//   "Ses: Orijinal  •  Altyazı: 🇬🇧 / 🇪🇸 / 🇵🇹 +10\n1080p • H.264 • 3.2 Mbps • AAC"
//   "Ses: 🇹🇷 / 🇬🇧  •  Altyazı: 🇹🇷 / 🇬🇧\n1080p"
//   "Ses: 🇬🇧\n720p"  (altyazı yoksa ikinci kısım yazılmaz)
function makeDescription(insp, opts = {}) {
  const audioFlags = (opts.audioFlags || insp.audioFlags || []);
  const subFlags = (opts.subFlags || []).filter(Boolean);
  const sesLabel = opts.sesLabel || (audioFlags.length ? audioFlags.map(flagOf).join(" / ") : "Orijinal");
  let line1 = "Ses: " + sesLabel;
  if (subFlags.length) {
    const show = subFlags.slice(0, 3);
    line1 += "  •  Altyazı: " + show.map(flagOf).join(" / ") + (subFlags.length > 3 ? " +" + (subFlags.length - 3) : "");
  }
  const parts = [opts.quality || insp.quality || "1080p"];
  if (insp.codec) parts.push(insp.codec);
  if (insp.mbps > 0) parts.push(insp.mbps.toFixed(1) + " Mbps");
  if (insp.audioCodec) parts.push(insp.audioCodec);
  return line1 + "\n" + parts.join(" • ");
}

// ---------------------------------------------------------
// domains.json — izlelan domain rotasyonu (tek sefer cache)
// ---------------------------------------------------------
const DOMAINS_URL = "https://cdn.izlelan.com/domains.json";
let _domainsCache = null, _domainsPromise = null;
async function IZL_domain(id, fallback) {
  try {
    _domainsPromise ||= fetchJson(DOMAINS_URL, { "User-Agent": DEFAULT_UA, Accept: "application/json" }, 6000)
      .then(d => { _domainsCache = d; return d; })
      .catch(() => null);
    const d = _domainsCache || (await _domainsPromise);
    const u = d && d.data && d.data.domains && d.data.domains[id];
    if (typeof u === "string" && /^https?:\/\//.test(u)) return u.replace(/\/+$/, "");
  } catch {}
  return fallback;
}


// ------------------------------------------------------------------
// ACE — arc018.stream — /search?keyword={imdb} -> data-token -> ajax players
// ------------------------------------------------------------------
const ACE_NAME = "Ace";
const ACE_DOMAIN = "https://arc018.stream";

// embed sayfasındaki tracks:/baseTracks: dizisinden altyazılar
function aceTracksFromHtml(html, pageUrl) {
  const out = [];
  const m = html.match(/(?:tracks|baseTracks)\s*[:=]\s*\[([\s\S]*?)\]/);
  if (!m) return out;
  const objs = m[1].match(/\{[\s\S]*?\}/g) || [];
  const base = originOf(pageUrl, ACE_DOMAIN);
  for (const o of objs) {
    if (o.toLowerCase().includes("thumbnail")) continue;
    const fm = o.match(/file\s*:\s*["']([^"']+)["']/);
    if (!fm) continue;
    let url = fm[1].replace(/\\\//g, "/");
    if (url.startsWith("/")) url = base + url;
    let label = (o.match(/label\s*:\s*["']([^"']+)["']/) || [])[1] || "";
    try { label = JSON.parse('"' + label + '"'); } catch {}
    out.push(makeSub({ url, label: label || url, headers: { Referer: base + "/", Origin: base, "User-Agent": DEFAULT_UA } }));
  }
  return out;
}

async function aceGetStreams(id, type, season, episode) {
  const ACE_DOMAIN = await IZL_domain("ace", "https://arc018.stream");
  const tmdbId = String(id || "").replace(/^tmdb:/i, "");
  const isTv = /^(tv|series|show|dizi|anime)$/i.test(String(type || ""));
  plog(ACE_NAME, "Tarama Başlatıldı -> TMDB: " + tmdbId + ", Tür: " + (isTv ? "tv" : "movie") + ", Sezon: " + (season || 1) + ", Bölüm: " + (episode || 1));
  if (!/^\d+$/.test(tmdbId)) return [];
  plog(ACE_NAME, "[Adım 1/4] IMDb ID çözümleniyor (" + tmdbId + ")...");
  const imdb = await tmdbImdbId(tmdbId, isTv ? "tv" : "movie");
  if (!imdb) { plog(ACE_NAME, "IMDb ID bulunamadı: " + tmdbId, "warn"); return []; }
  plog(ACE_NAME, "[Adım 2/4] Kesin IMDb araması yapılıyor (" + imdb + ")...");
  const searchUrl = ACE_DOMAIN + "/search?keyword=" + encodeURIComponent(imdb);
  const html = await fetchText(searchUrl, {
    "User-Agent": DEFAULT_UA, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    Referer: ACE_DOMAIN + "/",
  }, 4000);
  if (html === null) { plog(ACE_NAME, "Arama başarısız.", "warn"); return []; }
  let pageUrl = "";
  if (isTv) {
    const m = html.match(/href=["']((?:https?:\/\/[^\/]+)?\/watch-series\/[^"']+)["']/i);
    if (!m) { plog(ACE_NAME, "Dizi arama sonuçlarında bulunamadı.", "warn"); return []; }
    const slug = (m[1].match(/watch-series\/([^/]+)/) || [])[1];
    if (!slug) { plog(ACE_NAME, "Dizi slug bulunamadı.", "warn"); return []; }
    pageUrl = ACE_DOMAIN + "/episode/" + slug + "/s" + String(season || 1).padStart(2, "0") + "-e" + String(episode || 1).padStart(2, "0") + "/";
    plog(ACE_NAME, " İçerik bulundu (Dizi Bölümü)", "success");
  } else {
    const m = html.match(/href=["']((?:https?:\/\/[^\/]+)?\/watch-movie\/[^"']+)["']/i);
    if (!m) { plog(ACE_NAME, "Film arama sonuçlarında bulunamadı.", "warn"); return []; }
    pageUrl = m[1].startsWith("/") ? ACE_DOMAIN + m[1] : m[1];
    plog(ACE_NAME, " İçerik bulundu (Film)", "success");
  }
  plog(ACE_NAME, "[Adım 3/4] Oynatıcı sayfası taranıyor...");
  const page = await fetchText(pageUrl, { "User-Agent": DEFAULT_UA, Referer: searchUrl }, 4500);
  if (page === null) { plog(ACE_NAME, "Oynatıcı sayfası yüklenemedi.", "warn"); return []; }
  const token = (page.match(/data-token=["']([^"']+)["']/i) || [])[1];
  if (!token) { plog(ACE_NAME, "Oynatıcı belirteci (data-token) bulunamadı.", "warn"); return []; }
  let servers = null;
  try {
    const res = await fetch(ACE_DOMAIN + "/ajax/ajax.php", {
      method: "POST",
      headers: {
        "User-Agent": DEFAULT_UA, Referer: pageUrl, Origin: ACE_DOMAIN,
        "X-Requested-With": "XMLHttpRequest",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      },
      body: (isTv ? "players_show=" : "players=") + encodeURIComponent(token),
      signal: timeoutSignal(4500),
    });
    if (res.ok) servers = await res.json();
  } catch {}
  if (!Array.isArray(servers) || !servers.length) { plog(ACE_NAME, "Kullanılabilir video sunucusu bulunamadı.", "warn"); return []; }
  plog(ACE_NAME, "[Adım 4/4] Video akışı çözümleniyor (" + servers.length + " sunucu)...");
  const sorted = servers.slice().sort((a, b) => {
    const k = s => (String(s && s.name || "").toLowerCase().includes("vidmoly") || String(s && s.link || "").includes("kaembed") || String(s && s.link || "").includes("vidmoly")) ? 1 : 0;
    return k(b) - k(a);
  });
  // subget= parametresi: altyazı JSON listesi
  let subsUrl = "";
  for (const s of sorted) {
    const m = String(s && s.link || "").match(/sub(?:get|\.info)=([^&]+)/i);
    if (m && m[1]) { try { subsUrl = decodeURIComponent(m[1]); break; } catch {} }
  }
  const subsPromise = subsUrl
    ? fetchJson(subsUrl, { "User-Agent": DEFAULT_UA }, 3000).then(j => Array.isArray(j) ? j : []).catch(() => [])
    : Promise.resolve([]);
  let usedServer = null, usedHtml = "", m3u8 = "";
  for (const s of sorted) {
    if (!s || !s.link) continue;
    const h = await fetchText(s.link, { "User-Agent": DEFAULT_UA, Referer: pageUrl }, 5000);
    if (!h) continue;
    const m = h.match(/file\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i)
      || h.match(/sources\s*:\s*\[\s*\{\s*file\s*:\s*["']([^"']+)["']/i)
      || h.match(/https?:\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*/i);
    if (m) { usedServer = s; usedHtml = h; m3u8 = m[1] || m[0]; break; }
  }
  if (!m3u8) { plog(ACE_NAME, "m3u8 video akışı bulunamadı.", "warn"); return []; }
  const embedBase = originOf(usedServer.link, "https://kaembed.net");
  const [subList, manifest] = await Promise.all([
    subsPromise,
    fetchText(m3u8, { Referer: embedBase + "/", "User-Agent": DEFAULT_UA }, 2500).then(t => t || ""),
  ]);
  if (!manifest.includes("#EXTM3U")) { plog(ACE_NAME, "HLS manifesti doğrulanamadı.", "warn"); return []; }
  const subs = [];
  for (const s of subList) {
    if (s && s.file) {
      subs.push(makeSub({ url: s.file, label: s.label || "", headers: { "User-Agent": DEFAULT_UA, Referer: ACE_DOMAIN + "/", Origin: ACE_DOMAIN } }));
    }
  }
  for (const s of aceTracksFromHtml(usedHtml, usedServer.link)) subs.push(s);
  const finalSubs = finalizeSubs(subs);
  const hasTr = finalSubs.some(s => s.lang === "tr");
  const insp = inspectM3u8(manifest, m3u8);
  const desc = makeDescription(insp, {
    quality: insp.quality || "1080p",
    subFlags: finalSubs.map(s => s.lang),
    sesLabel: "Orijinal",
  });
  plog(ACE_NAME, "[Adım 4/4] TAMAMLANDI: 1 akış hazırlandı", "success");
  return [{
    name: ACE_NAME, title: ACE_NAME, description: desc, url: m3u8, quality: desc,
    format: "m3u8", subtitles: finalSubs,
    headers: { "User-Agent": DEFAULT_UA, Referer: embedBase + "/", Origin: embedBase },
    siteHintAltyazi: hasTr,
  }];
}


const __rawGetStreams = aceGetStreams;
async function getStreams(id, type, season, episode) {
  const arr = await __rawGetStreams(id, type, season, episode);
  return (Array.isArray(arr) ? arr : []).map(s => {
    if (!s || typeof s !== "object") return s;
    const o = { ...s, provider: s.provider || "Ace", title: "Ace" };
    if (!o.type && o.format) o.type = o.format;
    return o;
  });
}
if (typeof globalThis !== "undefined") globalThis.getStreams = getStreams;
if (typeof global !== "undefined") global.getStreams = getStreams;
if (typeof window !== "undefined") window.getStreams = getStreams;
if (typeof module !== "undefined" && module.exports) module.exports.getStreams = getStreams;
