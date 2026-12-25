// =====================================================================
//  perona.js — izlelan "perona" provider'ının temiz, bağımsız portu (lama-tv)
//  Üretim: build/src_perona.js — elle düzenlemeyin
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
// PERONA — q.vidgold.vip — /tv|movie?id=&mode=json&sources={v} + subsync
// ------------------------------------------------------------------
const PER_NAME = "Perona";
const PER_API = "https://q.vidgold.vip";
const PER_SITE = "https://vidqueen.st";
const PER_VARIANTS = ["", "s1", "s9"];
const PER_FALLBACK = ["s4", "s8", "s2", "s3"];

function perHeaders() {
  return {
    "User-Agent": DEFAULT_UA, Accept: "application/json",
    "Accept-Language": "en-US,en;q=0.9",
    "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Dest": "document", "Sec-Fetch-User": "?1",
    "Upgrade-Insecure-Requests": "1",
    Origin: PER_SITE, Referer: PER_SITE + "/",
  };
}
// source objesi -> adaylar (orijinal rt())
function perCandidates(resp) {
  const src = resp && resp.source;
  if (!src || typeof src !== "object") return [];
  const out = [];
  const label = String(src.label || src.source || "").trim();
  const isMp4 = u => String(src.type || "").toLowerCase() === "mp4" || /\.mp4(?:[?#]|$)/i.test(u);
  if (Array.isArray(src.qualities)) {
    for (const q of src.qualities) {
      const u = String(q && (q.url || q.file) || "").trim();
      if (!/^https?:\/\//i.test(u)) continue;
      out.push({ url: u, format: isMp4(u) ? "mp4" : "m3u8", qualityHint: q.quality ? String(q.quality) : q.label ? String(q.label) : undefined, codecHint: q.codec || src.codec, serverLabel: label });
    }
  }
  const u = String(src.url || src.file || "").trim();
  if (/^https?:\/\//i.test(u) && !out.some(o => o.url === u)) {
    out.push({ url: u, format: isMp4(u) ? "mp4" : "m3u8", qualityHint: src.quality ? String(src.quality) : undefined, codecHint: src.codec, serverLabel: label });
  }
  return out;
}
async function perProbe(cand, headers) {
  try {
    if (cand.format === "mp4") {
      const st = await fetchStatus(cand.url, headers, 4500);
      if (st && st !== 405) return null;
      return { cand, insp: inspectM3u8("", cand.url), quality: cand.qualityHint || "1080p", m3u8Text: "" };
    }
    const text = await fetchText(cand.url, headers, 5000);
    if (text === null) return null;
    const insp = inspectM3u8(text, cand.url);
    const isMp4 = !text.includes("#EXTM3U");
    const q = insp.quality || (cand.qualityHint && cand.qualityHint.toLowerCase() !== "auto" ? cand.qualityHint : "1080p");
    return { cand, insp, quality: q, m3u8Text: isMp4 ? "" : text, format: isMp4 ? "mp4" : "m3u8" };
  } catch { return null; }
}
// /subtitles + /subsync -> senkronlu vtt listesi (orijinal st() sadeleştirilmiş)
function normSubUrl(u) { return String(u || "").trim().replace(/[?#].*$/, ""); }
async function perSubtitles(api, tmdbId, isTv, s, e) {
  const headers = { "User-Agent": DEFAULT_UA, Referer: PER_SITE + "/" };
  const subUrl = isTv ? api + "/subtitles/tv/" + encodeURIComponent(tmdbId) + "/" + s + "/" + e
                      : api + "/subtitles/movie/" + encodeURIComponent(tmdbId);
  const syncUrl = isTv ? api + "/subsync/tv/" + encodeURIComponent(tmdbId) + "/" + s + "/" + e + ".json"
                       : api + "/subsync/movie/" + encodeURIComponent(tmdbId) + ".json";
  const [list, sync] = await Promise.all([fetchJson(subUrl, perHeaders(), 6000), fetchJson(syncUrl, perHeaders(), 6000)]);
  const tracks = (sync && sync.status === "ready" && sync.tracks && typeof sync.tracks === "object") ? sync.tracks : null;
  const out = [];
  const raw = (Array.isArray(list) ? list : []).concat([]);
  for (const item of raw) {
    const file = String(item && (item.file || item.url) || "").trim();
    if (!/^https?:\/\//i.test(file)) continue;
    const label = String(item.label || item.language || item.name || "Subtitle").trim();
    const forced = /\bforced\b/i.test(label);
    const norm = normSubUrl(file);
    const t = tracks && tracks[norm];
    const url = t && t.f ? api + "/subsync/f/" + encodeURIComponent(String(t.f).trim()) + ".vtt" : file;
    out.push({ sub: makeSub({ url, label, isForced: forced, type: "vtt", headers }), partial: !!(t && t.p) });
  }
  const finals = finalizeSubs(out.map(o => o.sub));
  // yinelenen dil+forced için "#n" numaralandırma (orijinal davranış)
  const counts = {};
  for (const s of finals) {
    const k = s.lang + ":" + (s.isForced ? "f" : "n");
    counts[k] = (counts[k] || 0) + 1;
    if (counts[k] > 1) { s.name += " #" + counts[k]; s.label = s.name; s.title = s.name; }
  }
  return finals;
}

async function peronaGetStreams(id, type, season, episode) {
  const tmdbId = String(id || "").replace(/^tmdb:/i, "");
  const isTv = /^(tv|series|show|dizi|anime)$/i.test(String(type || ""));
  plog(PER_NAME, "[Adım 1/3] Tarama Başlatıldı -> TMDB: " + tmdbId + ", Tür: " + (isTv ? "tv" : "movie") + (isTv ? " (S" + season + "E" + episode + ")" : ""));
  if (!/^\d+$/.test(tmdbId)) return [];
  const s = season || 1, e = episode || 1;
  plog(PER_NAME, "[Adım 2/3] Sunucular ve sese senkronlu altyazılar sorgulanıyor...");
  const api = await IZL_domain("perona", PER_API);
  const call = v => {
    const q = v ? "&sources=" + encodeURIComponent(v) : "";
    const u = isTv
      ? api + "/tv?id=" + encodeURIComponent(tmdbId) + "&season=" + s + "&episode=" + e + "&mode=json" + q
      : api + "/movie?id=" + encodeURIComponent(tmdbId) + "&mode=json" + q;
    return fetchJson(u, perHeaders(), 7500);
  };
  const [resps, subs] = await Promise.all([Promise.all(PER_VARIANTS.map(call)), perSubtitles(api, tmdbId, isTv, s, e)]);
  const cands = [], seen = new Set();
  const extraSubs = [];
  const ingest = r => {
    for (const c of perCandidates(r)) if (!seen.has(c.url)) { seen.add(c.url); cands.push(c); }
    if (r && Array.isArray(r.subtitles)) for (const sb of r.subtitles) extraSubs.push(sb);
  };
  resps.forEach(ingest);
  if (!cands.length) {
    plog(PER_NAME, "Birincil sunucular boş, yedek sunucular taranıyor...");
    const fb = await Promise.all(PER_FALLBACK.map(call));
    fb.forEach(ingest);
  }
  if (!cands.length) { plog(PER_NAME, "Aktif akış bulunamadı."); return []; }
  for (const item of extraSubs) {
    const file = String(item && (item.file || item.url) || "").trim();
    if (/^https?:\/\//i.test(file)) {
      subs.push(makeSub({ url: file, label: item.label || item.language || item.name || "", isForced: /\bforced\b/i.test(String(item.label || "")), headers: { "User-Agent": DEFAULT_UA, Referer: PER_SITE + "/" } }));
    }
  }
  const finalSubs = finalizeSubs(subs);
  const headers = { "User-Agent": DEFAULT_UA, Referer: PER_SITE + "/" };
  const probed = (await Promise.all(cands.slice(0, 4).map(c => perProbe(c, headers)))).filter(Boolean);
  const out = probed.map((p, i) => {
    const n = probed.length > 1 ? PER_NAME + " [" + (i + 1) + "]" : PER_NAME;
    const desc = makeDescription(p.insp, {
      quality: p.quality,
      subFlags: finalSubs.map(x => x.lang),
    });
    return { name: n, title: n, description: desc, url: p.cand.url, quality: desc, format: p.format || p.cand.format, headers, subtitles: finalSubs };
  });
  plog(PER_NAME, "[Adım 3/3] TAMAMLANDI: " + out.length + " akış + " + finalSubs.length + " senkronlu altyazı hazırlandı", out.length ? "success" : "info");
  return out;
}


const __rawGetStreams = peronaGetStreams;
async function getStreams(id, type, season, episode) {
  const arr = await __rawGetStreams(id, type, season, episode);
  return (Array.isArray(arr) ? arr : []).map(s => {
    if (!s || typeof s !== "object") return s;
    const o = { ...s, provider: s.provider || "Perona", title: "Perona" };
    if (!o.type && o.format) o.type = o.format;
    return o;
  });
}
if (typeof globalThis !== "undefined") globalThis.getStreams = getStreams;
if (typeof global !== "undefined") global.getStreams = getStreams;
if (typeof window !== "undefined") window.getStreams = getStreams;
if (typeof module !== "undefined" && module.exports) module.exports.getStreams = getStreams;
