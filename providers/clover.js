// =====================================================================
//  clover.js — izlelan "clover" provider'ının temiz, bağımsız portu (lama-tv)
//  Üretim: build/src_clover.js — elle düzenlemeyin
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
// CLOVER — japierdolevid.com — embed -> POST /stream -> AES paket
// ------------------------------------------------------------------
const CLO_NAME = "Clover";
const CLO_DOMAIN = "https://japierdolevid.com";

const CLO_CRYPTO =
  (typeof CryptoJS !== "undefined" && CryptoJS) ||
  (typeof globalThis !== "undefined" && globalThis.CryptoJS) ||
  (typeof require === "function" ? (() => { try { return require("crypto-js"); } catch { return null; } })() : null);

// sayfadaki obfuske "cr" değerini çıkar (orijinal An() — 4 desen)
function cloExtractCr(html) {
  try {
    let m = html.match(/var\s+_\w+a\s*=\s*'([^']+)';\s*var\s+_\w+b\s*=\s*'([^']+)';\s*var\s+_\w+f\s*=\s*function/);
    if (m) return m[1].split("").reverse().join("") + m[2].split("").reverse().join("");
    m = html.match(/var\s+_\w+a\s*=\s*atob\('([^']+)'\);\s*var\s+_\w+b\s*=\s*atob\('([^']+)'\);/);
    if (m) {
      const dec = s => { try { return atob(s); } catch { return CLO_CRYPTO ? CLO_CRYPTO.enc.Base64.parse(s).toString(CLO_CRYPTO.enc.Utf8) : ""; } };
      return dec(m[1]) + dec(m[2]);
    }
    m = html.match(/var\s+_\w+a\s*=\s*\[([0-9,]+)\];\s*var\s+_\w+b\s*=\s*\[([0-9,]+)\];\s*var\s+_\w+r\s*=\s*'';\s*for/);
    if (m) {
      const a = m[1].split(",").map(Number), b = m[2].split(",").map(Number);
      let r = "";
      for (let i = 0; i < a.length; i++) r += String.fromCharCode(a[i] ^ b[i % b.length]);
      return r;
    }
    m = html.match(/var\s+_\w+a\s*=\s*\[([0-9,]+)\];\s*var\s+_\w+r\s*=\s*'';\s*for[^;]+;[^;]+;[^)]+\)\s*\{?.*String\.fromCharCode\([^\]]+\]\s*([+-])\s*(\d+)\)/);
    if (m) {
      const a = m[1].split(",").map(Number), sign = m[2], n = parseInt(m[3], 10);
      let r = "";
      for (const v of a) r += String.fromCharCode(sign === "-" ? v - n : v + n);
      return r;
    }
  } catch {}
  return null;
}
// hex XOR (orijinal kn())
function cloHexXor(ept, cr) {
  let r = "";
  for (let i = 0; i < ept.length; i++) {
    r += (parseInt(ept[i], 16) ^ parseInt(cr[i % cr.length], 16)).toString(16);
  }
  return r;
}
const cloRandHex = n => { let r = ""; const h = "0123456789abcdef"; for (let i = 0; i < n; i++) r += h[Math.floor(Math.random() * 16)]; return r; };
const cloRand = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
const cloPick = a => a[Math.floor(Math.random() * a.length)];
// imza parametreleri (orijinal _gfp())
function cloSigParams(finalUrl) {
  let ref = "";
  try { ref = btoa(finalUrl).substring(0, cloRand(20, 40)); } catch {}
  return {
    _sig: cloRandHex(64), _nonce: cloRandHex(32),
    _ts2: Date.now() - cloRand(100, 500),
    _v: "2." + cloRand(1, 9) + "." + cloRand(0, 99),
    _sid: cloRandHex(24), _ref: ref,
    _enc: cloPick(["rsa4096", "ed25519", "x25519", "secp384r1"]),
    _mode: cloPick(["ecb", "ofb", "cfb8", "xts"]),
    _iter: cloRand(1000, 5000),
    _salt: cloRandHex(16), _hmac: cloRandHex(40),
    _pad: cloPick(["ansix923", "iso7816", "zero", "none"]),
    _cmp: Math.random() > 0.5 ? "gzip" : "none",
    _fmt: cloRand(1, 3), _fl: cloRand(0, 7),
  };
}
function cloBrowserSig() {
  return { ts: Date.now(), sw: 1920, sh: 1080, plt: 420, tz: -180, lang: "tr-TR", pl: "Win32", ct: 8, dm: 24, td: 0, cv: 1, wg: 1 };
}
// AES-CBC decrypt -> utf8 (orijinal Rt())
function cloAesDecrypt(d, keyWA, ivHex) {
  if (!CLO_CRYPTO) return null;
  try {
    return CLO_CRYPTO.AES.decrypt(d, keyWA, { iv: CLO_CRYPTO.enc.Hex.parse(ivHex), padding: CLO_CRYPTO.pad.Pkcs7 }).toString(CLO_CRYPTO.enc.Utf8) || null;
  } catch { return null; }
}
function cloSleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function cloverGetStreams(id, type, season, episode) {
  const tmdbId = String(id || "").replace(/^tmdb:/i, "");
  const isTv = /^(tv|series|show|dizi|anime)$/i.test(String(type || ""));
  plog(CLO_NAME, "Tarama Başlatıldı -> TMDB: " + tmdbId + ", Tür: " + (isTv ? "tv" : "movie") + (isTv ? " (S" + season + "E" + episode + ")" : ""));
  if (!/^\d+$/.test(tmdbId)) return [];
  const base = (await IZL_domain("clover", CLO_DOMAIN)).replace(/\/+$/, "");
  const embedUrl = isTv
    ? base + "/embed/tv?tmdb=" + encodeURIComponent(tmdbId) + "&season=" + (season || 1) + "&episode=" + (episode || 1) + "&ds_lang=tr"
    : base + "/embed/movie?tmdb=" + encodeURIComponent(tmdbId) + "&ds_lang=tr";
  plog(CLO_NAME, "[Adım 1/4] Oynatıcı sayfasına bağlanılıyor: " + embedUrl);
  let html = "", cookie = "", finalUrl = embedUrl;
  try {
    const res = await fetch(embedUrl, {
      headers: { "User-Agent": DEFAULT_UA, Referer: base + "/", Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
      signal: timeoutSignal(8000),
    });
    if (!res.ok) { plog(CLO_NAME, "Oynatıcı sayfası açılamadı: HTTP " + res.status, "warn"); return []; }
    const sc = res.headers && res.headers.get ? (res.headers.get("set-cookie") || "") : "";
    const pm = String(sc).match(/PHPSESSID=[^;,\s]+/i);
    if (pm) cookie = pm[0];
    html = await res.text();
    finalUrl = res.url || embedUrl;
  } catch (err) { plog(CLO_NAME, "Oynatıcı sayfası açılamadı: " + err.message, "warn"); return []; }
  plog(CLO_NAME, "[Adım 2/4] Güvenlik anahtarları çözümleniyor...");
  const cr = cloExtractCr(html);
  const ept = (html.match(/var\s+_ept\s*=\s*'([^']+)'/) || [])[1];
  const ws = (html.match(/var\s+_ws\s*=\s*'([^']+)'/) || [])[1];
  if (!cr || !ept || !ws || !CLO_CRYPTO) { plog(CLO_NAME, "Gerekli güvenlik parametreleri sayfada bulunamadı.", "warn"); return []; }
  const pt = cloHexXor(ept, cr);
  const wc = CLO_CRYPTO.SHA256(ws + cr).toString(CLO_CRYPTO.enc.Hex).substring(0, 16);
  const sig = cloSigParams(finalUrl);
  const body = Object.assign({}, sig, { pt, cr, wc, bs: cloBrowserSig(), _x: sig._sig.substring(0, 8) });
  // embed path yönlendirmiş olabilir
  let host = base, path = isTv ? "/embed/tv" : "/embed/movie";
  const fm = finalUrl.match(/^(https?:\/\/[^\/?#]+)([^?#]*)/i);
  if (fm) { host = fm[1]; if (fm[2]) path = fm[2].replace(/\/+$/, ""); }
  const streamUrl = host + path + "/stream";
  plog(CLO_NAME, "[Adım 3/4] Sunucu zamanlama doğrulaması yapılıyor...");
  await cloSleep(300);
  const postHeaders = {
    "User-Agent": DEFAULT_UA, Referer: finalUrl,
    "Content-Type": "application/json", Accept: "application/json, text/plain, */*",
  };
  if (cookie) postHeaders.Cookie = cookie;
  let j = null;
  try {
    const res = await fetch(streamUrl, { method: "POST", headers: postHeaders, body: JSON.stringify(body), signal: timeoutSignal(8000) });
    if (res.ok) j = await res.json();
  } catch {}
  if (!j || !j.s || !j.d || !j.x) { plog(CLO_NAME, "Geçersiz akış yanıtı.", "warn"); return []; }
  plog(CLO_NAME, "[Adım 4/4] AES akış verileri çözümleniyor...");
  const outerKey = CLO_CRYPTO.SHA256((j.p1 || "") + (j.p2 || "") + (j.p3 || "") + (j.p4 || "") + cr + j.x);
  const plain = cloAesDecrypt(j.d, outerKey, j.v);
  if (!plain) { plog(CLO_NAME, "Dış paket şifresi çözülemedi.", "error"); return []; }
  let data = null;
  try { data = JSON.parse(plain); } catch {}
  if (!data) { plog(CLO_NAME, "Akış verisi ayrıştırılamadı.", "error"); return []; }
  let hlsUrl = data.hls_url || "";
  let template = "";
  if (typeof data.processed_template === "string" && data.processed_template.length) template = data.processed_template;
  else if (data.encrypted_player_data && data.encrypted_player_data.ct) {
    const e = data.encrypted_player_data;
    const innerKey = CLO_CRYPTO.enc.Hex.parse((e.k1 || "") + (e.k2 || "") + (e.k3 || "") + (e.k4 || ""));
    template = cloAesDecrypt(e.ct, innerKey, e.iv) || "";
  }
  let rawSubs = [];
  if (template) {
    if (!hlsUrl) {
      const m = template.match(/videoHls\s*:\s*['"]([^'"]+)['"]/i) || template.match(/videoSrc\s*:\s*['"]([^'"]+)['"]/i) || template.match(/file\s*:\s*['"]([^'"]+\.m3u8[^'"]*)['"]/i);
      if (m) hlsUrl = m[1];
    }
    const sm = template.match(/subtitles\s*:\s*(\[[^;]+?\])\s*,/s);
    if (sm) { try { rawSubs = JSON.parse(sm[1]); } catch {} }
  }
  if (!hlsUrl) { plog(CLO_NAME, "Master m3u8 akış bağlantısı bulunamadı.", "warn"); return []; }
  const subHeaders = { "User-Agent": DEFAULT_UA, Referer: base + "/" };
  const subs = [];
  for (const s of (Array.isArray(rawSubs) ? rawSubs : [])) {
    const u = s && (s.src || s.file);
    if (!u || !String(u).startsWith("http")) continue;
    const label = String(s.label || "").trim();
    const forced = !!s.forced || /forced/i.test(label) || /forced/i.test(String(u));
    subs.push(makeSub({ url: String(u), langStr: s.lang || s.label, label, isForced: forced, type: "vtt", headers: subHeaders }));
  }
  const finalSubs = finalizeSubs(subs);
  const manifest = await fetchText(hlsUrl, { "User-Agent": DEFAULT_UA, Referer: base + "/", Origin: base }, 3500) || "";
  const insp = inspectM3u8(manifest, hlsUrl);
  const desc = makeDescription(insp, { subFlags: finalSubs.map(x => x.lang), audioFlags: finalSubs.length ? ["tr", "en"] : insp.audioFlags });
  plog(CLO_NAME, "TAMAMLANDI: akış hazır", "success");
  return [{
    name: CLO_NAME, title: CLO_NAME, description: desc, url: hlsUrl, quality: desc,
    format: "m3u8", subtitles: finalSubs,
    headers: { "User-Agent": DEFAULT_UA, Referer: base + "/", Origin: base },
  }];
}


const __rawGetStreams = cloverGetStreams;
async function getStreams(id, type, season, episode) {
  const arr = await __rawGetStreams(id, type, season, episode);
  return (Array.isArray(arr) ? arr : []).map(s => {
    if (!s || typeof s !== "object") return s;
    const o = { ...s, provider: s.provider || "Clover", title: "Clover" };
    if (!o.type && o.format) o.type = o.format;
    return o;
  });
}
if (typeof globalThis !== "undefined") globalThis.getStreams = getStreams;
if (typeof global !== "undefined") global.getStreams = getStreams;
if (typeof window !== "undefined") window.getStreams = getStreams;
if (typeof module !== "undefined" && module.exports) module.exports.getStreams = getStreams;
