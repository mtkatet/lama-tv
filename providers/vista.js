// =====================================================================
//  vista.js — izlelan "vista" provider'ının temiz, bağımsız portu (lama-tv)
//  Üretim: build/src_vista.js — elle düzenlemeyin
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
// VISTA — dizipalorj5.live — /ara?q= -> slug eşleş -> doğrula ->
//         /embed.php?slug=&json=1 -> {ok,src,subs}
// ------------------------------------------------------------------
const VIS_NAME = "Vista";
const VIS_DOMAIN = "https://dizipalorj5.live";

function visSlugMatch(a, b) {
  if (a.length < 4 || b.length < 4) return false;
  return Math.min(a.length, b.length) / Math.max(a.length, b.length) >= 0.78 && (a.includes(b) || b.includes(a));
}
// arama sonucu HTML -> kartlar (orijinal ot())
function visParseCards(html, isTv) {
  const out = [], seen = new Set();
  const want = isTv ? "/dizi/" : "/film/";
  const re = /<a\b[^>]*href="(\/(?:film|dizi)\/([a-z0-9-]+))"[^>]*>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const href = m[1], slug = m[2];
    if (!href || !slug || !href.startsWith(want) || seen.has(href)) continue;
    const start = m.index + m[0].length;
    const end = html.indexOf("</a>", start);
    if (end === -1 || end - start > 4000) continue;
    const inner = html.slice(start, end);
    const h = inner.match(/<h[234][^>]*>([\s\S]*?)<\/h[234]>/i);
    const alt = inner.match(/\balt="([^"]+)"/i);
    const ti = m[0].match(/\btitle="([^"]+)"/i);
    const title = (h ? h[1].replace(/<[^>]+>/g, " ").trim() : "")
      || (alt ? alt[1].trim() : "")
      || (ti ? ti[1].replace(/\s*(?:fragman[ıi]\s+ve\s+konusu|izle).*$/i, "").trim() : "")
      || slug.replace(/-/g, " ");
    if (title) {
      seen.add(href);
      out.push({ href, slug, title: title.replace(/\s+/g, " ").trim() });
    }
  }
  return out;
}
// slug puanlama (orijinal lt())
function visMatch(cards, slugs) {
  const out = [], seen = new Set();
  for (const c of cards) {
    if (!c.href || seen.has(c.href)) continue;
    const cands = [...new Set([slugify(c.title), slugify(c.slug.replace(/-/g, " "))].filter(Boolean))];
    let score = 0;
    if (cands.some(x => slugs.includes(x))) score = 100;
    else if (cands.some(x => slugs.some(s => visSlugMatch(x, s)))) score = 70;
    if (score) { seen.add(c.href); out.push({ card: c, score }); }
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 3).map(o => o.card);
}
// detay sayfası doğrulama (orijinal ct())
function visVerify(html, slugs, year, cast, isTv) {
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = h1 ? h1[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : "";
  const slug = slugify(title);
  if (!slug || (!slugs.includes(slug) && !slugs.some(s => visSlugMatch(slug, s)))) return false;
  const ym = isTv
    ? html.match(/class="meta-line"[\s\S]{0,200}?<li>\s*((?:19|20)\d{2})/i) || html.match(/"datePublished"\s*:\s*"((?:19|20)\d{2})/i)
    : html.match(/class="movie-year"[^>]*>\s*\(?((?:19|20)\d{2})\)?/i) || html.match(/"datePublished"\s*:\s*"((?:19|20)\d{2})/i);
  const pageYear = ym ? parseInt(ym[1], 10) : null;
  const low = html.toLowerCase();
  if (year && pageYear) {
    if (Math.abs(pageYear - year) <= 1) return true;
    return (cast || []).filter(c => c && c.length >= 5 && low.includes(c.toLowerCase())).length >= 2;
  }
  if (slugs.includes(slug)) return true;
  return (cast || []).some(c => c && c.length >= 5 && low.includes(c.toLowerCase()));
}
// bölüm slug'ı (orijinal ut())
function visEpisodeSlug(html, s, e) {
  const re = new RegExp('href="\\/bolum\\/([a-z0-9-]+-' + s + '-sezon-' + e + '-bolum)"', "i");
  return (html.match(re) || [])[1] || null;
}
async function visVerifySubs(subs, base, headers) {
  const out = [];
  for (const s of subs.slice(0, 6)) {
    const text = await fetchText(s.url, headers, 4500);
    if (text === null) continue;
    const head = text.slice(0, 256).trim();
    if (!head || (!head.includes("WEBVTT") && !/^\d+\s*\r?\n\d{2}:\d{2}/.test(head))) continue;
    out.push(makeSub({
      url: s.url, langStr: s.lang, label: s.label,
      type: head.includes("WEBVTT") ? "vtt" : "srt", headers,
    }));
  }
  return out;
}

async function vistaGetStreams(id, type, season, episode) {
  const tmdbId = String(id || "").replace(/^tmdb:/i, "");
  const isTv = /^(tv|series|show|dizi|anime)$/i.test(String(type || ""));
  plog(VIS_NAME, "[Adım 1/4] Tarama Başlatıldı -> TMDB: " + tmdbId + ", Tür: " + (isTv ? "tv" : "movie") + (isTv ? " (S" + season + "E" + episode + ")" : ""));
  if (!/^\d+$/.test(tmdbId)) return [];
  const meta = await tmdbMeta(tmdbId, isTv ? "tv" : "movie");
  if (!meta || !meta.titles.length) return [];
  const slugs = [...new Set(meta.titles.map(slugify).filter(Boolean))];
  const titles = [];
  for (const t of meta.titles) {
    const s = String(t || "").trim();
    if (!s || s.length < 2) continue;
    if (titles.some(x => x.toLowerCase() === s.toLowerCase())) continue;
    titles.push(s);
    if (titles.length >= 3) break;
  }
  const base = (await IZL_domain("vista", VIS_DOMAIN)).replace(/\/+$/, "");
  const headers = { "User-Agent": DEFAULT_UA, Referer: base + "/", Accept: "text/html,application/xhtml+xml,*/*" };
  plog(VIS_NAME, "[Adım 2/4] Kaynakta aranıyor (" + titles[0] + ")...");
  let cards = [];
  for (const t of titles.slice(0, 2)) {
    const html = await fetchText(base + "/ara?q=" + encodeURIComponent(t), headers, 4500);
    if (html === null) continue;
    cards = visMatch(visParseCards(html, isTv), slugs);
    if (cards.length) break;
  }
  if (!cards.length) { plog(VIS_NAME, "Eşleşen içerik bulunamadı.", "warn"); return []; }
  plog(VIS_NAME, "[Adım 3/4] İçerik doğrulanıyor (" + cards[0].title + ")...");
  let slug = "";
  for (const c of cards) {
    const html = await fetchText(base + c.href, headers, 5000);
    if (html === null) continue;
    if (!visVerify(html, slugs, meta.year, meta.cast, isTv)) continue;
    if (isTv) {
      const es = visEpisodeSlug(html, season || 1, episode || 1);
      if (es) { slug = es; break; }
    } else { slug = c.slug; break; }
  }
  if (!slug) { plog(VIS_NAME, "Doğrulanmış içerik veya hedef bölüm bulunamadı.", "warn"); return []; }
  plog(VIS_NAME, "[Adım 4/4] Akış ve altyazılar canlı doğrulanıyor...");
  const api = base + "/embed.php?slug=" + encodeURIComponent(slug) + (isTv ? "&json=1" : "&type=film&json=1");
  const j = await fetchJson(api, { "User-Agent": DEFAULT_UA, Referer: base + "/", Accept: "application/json" }, 7000);
  if (!j || !j.ok || !j.src) { plog(VIS_NAME, "Oynatıcı akış adresi dönmedi.", "warn"); return []; }
  const streamUrl = resolveUrl(j.src, base);
  if (!streamUrl) return [];
  const playHeaders = { "User-Agent": DEFAULT_UA, Referer: base + "/", Origin: base };
  const rawSubs = (Array.isArray(j.subs) ? j.subs : [])
    .map(s => ({ url: resolveUrl(s && s.src, base), lang: String(s && s.lang || "").trim(), label: String(s && (s.label || s.lang) || "").trim() }))
    .filter((s, i, arr) => s.url && arr.findIndex(x => x.url === s.url) === i);
  const [manifest, subs] = await Promise.all([
    fetchText(streamUrl, playHeaders, 5500).then(t => (t && t.includes("#EXTM3U")) ? t : ""),
    visVerifySubs(rawSubs, base, playHeaders),
  ]);
  if (!manifest) { plog(VIS_NAME, "HLS manifest doğrulaması başarısız.", "warn"); return []; }
  const finalSubs = finalizeSubs(subs);
  const insp = inspectM3u8(manifest, streamUrl);
  const desc = makeDescription(insp, {
    subFlags: [...finalSubs.map(x => x.lang), ...insp.subLangs],
    audioFlags: insp.audioFlags.length ? insp.audioFlags : [/LANGUAGE="(?:tr|tur)"/i.test(manifest) ? "tr" : "en"],
  });
  plog(VIS_NAME, "TAMAMLANDI: akış hazır", "success");
  return [{
    name: VIS_NAME, title: VIS_NAME, description: desc, url: streamUrl, quality: desc,
    format: "m3u8", subtitles: finalSubs, headers: playHeaders,
  }];
}


const __rawGetStreams = vistaGetStreams;
async function getStreams(id, type, season, episode) {
  const arr = await __rawGetStreams(id, type, season, episode);
  return (Array.isArray(arr) ? arr : []).map(s => {
    if (!s || typeof s !== "object") return s;
    const o = { ...s, provider: s.provider || "Vista", title: "Vista" };
    if (!o.type && o.format) o.type = o.format;
    return o;
  });
}
if (typeof globalThis !== "undefined") globalThis.getStreams = getStreams;
if (typeof global !== "undefined") global.getStreams = getStreams;
if (typeof window !== "undefined") window.getStreams = getStreams;
if (typeof module !== "undefined" && module.exports) module.exports.getStreams = getStreams;
