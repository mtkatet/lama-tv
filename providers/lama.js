// =====================================================================
//  lama.js — "Lama TV" aggregate provider (izlelan mantığı)
//  5 backend'i PARALEL çalıştırır, sonuçları tek listede birleştirir:
//   Roger (roketdizi) -> Hancock -> Marco -> Urouge -> Newgate
//  Bir backend boş dönerse/hata verirse diğerleri yine listeye girer.
// =====================================================================

"use strict";


// ##################### BACKEND: roger #####################
const __backend_roger = (() => {
// =====================================================================
//  ROGER PROVIDER — TEMİZ / OKUNABİLİR / BAĞIMSIZ SÜRÜM
//  Kaynak : https://izlelan.com/providers/roger.js (deobfuscate + rename)
//  Site   : PROVIDER_DOMAIN sabiti (şu an roketdizi.life)
//  Not    : izlelan altyapısına bağımlı parçalar (domains.json, availability
//           index, AI altyazı servisi, raporlama) çıkarıldı — self-contained.
//  Format : Nuvio modülü -> export: getStreams(tmdbId, type, season, ep)
// ---------------------------------------------------------------------
//  VERİ AKIŞI (hangi veri nereden geliyor):
//
//   tmdbId  --(TMDB /external_ids)-->  imdbId  ("tt0137523")
//   PROVIDER_DOMAIN (veya CUSTOM_DOMAINS_URL) -->  baseUrl (roketdizi.life)
//
//   imdbId  --(site API: /api/bg/searchContent | /api/mj)-->  { slug, title }
//   baseUrl+slug --(HTML)-->  "secureData" şifreli blob
//   secureData --(JSON | base64 | AES-CBC çözüm)-->  RelatedResults
//   RelatedResults.getEpisodeSources / getMoviePartSourcesById_*
//         -->  [ { source_name, language_name, source_content=iframeURL } ]
//   iframeURL (pichive/dplayer iframe.php?v=ID)
//         --(HTML)-->  window.NP_CONFIG { sources[].master, subtitles[], gate }
//                      + openPlayer(id) -> source2.php -> m3u8
//                      + file:av("...") + k:"..." -> decode
//                      + regex .m3u8
//         -->  { hlsUrl, subtitles[], origin }
//   gate (PoW) --> "&p=..." eki master/subtitle URL'lerine eklenir
//   hlsUrl --(HEAD playlist)-->  kalite/codec/dil bilgisi -> description
//
//   Sonuç: [ { name, title, description, url, format, headers, subtitles } ]
// =====================================================================

"use strict";
// Crypto erişimi iki yollu:
//  - Nuvio/QuickJS ortamında global `CryptoJS` (veya require("crypto-js")) var
//  - Node test ortamında built-in `crypto` modülü kullanılır
const CryptoJSLib =
  (typeof CryptoJS !== "undefined" && CryptoJS) ||
  (typeof globalThis !== "undefined" && globalThis.CryptoJS) ||
  (() => { try { return typeof require === "function" ? require("crypto-js") : null; } catch { return null; } })();
const nodeCrypto = (() => {
  try { return typeof require === "function" ? require("crypto") : null; } catch { return null; }
})();

// =====================================================================
// [1] GENEL YARDIMCILAR
// =====================================================================

const PROVIDER_ID = "roger";
const PROVIDER_NAME = "Roger";
const BOT_UA = "okhttp/4.9.2"; // sitede mobil app gibi görünmek için

// fetch için zaman aşımı sinyali (AbortSignal.timeout yedeğiyle)
function timeoutSignal(ms) {
  if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) {
    return AbortSignal.timeout(ms);
  }
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

// Konsol + (varsa) Nuvio dev-log endpoint'ine log
function log(name, msg, level = "info", details) {
  const tag = "[" + name + "]";
  if (level === "error") console.error(tag, msg, details || "");
  else if (level === "warn") console.warn(tag, msg, details || "");
  else console.log(tag, msg, details || "");
  try {
    const devLog = (globalThis || global).__NUVIO_DEV_LOG_URL__;
    if (typeof devLog === "string" && devLog.startsWith("http")) {
      fetchHttp(devLog, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: name, level, message: msg, details }),
      }).catch(() => {});
    }
  } catch {}
}

// curl alt süreciyle ham istek -> fetch-benzeri response nesnesi döner.
// Node fetch'in TLS parmak izi Cloudflare tarafından engellendiğinde
// (403 / ETIMEDOUT) yedek olarak kullanılır; curl gerçek tarayıcı
// TLS'i gibi geçiyor. Nuvio ortamında child_process yoksa null döner.
function fetchRawViaCurl(url, opts = {}) {
  try {
    const { execFileSync } = require("child_process");
    const u = String(url && url.url ? url.url : url);
    const args = ["-sS", "-L", "--compressed", "--max-time", "30",
      "-w", "\n__ST__%{http_code}\n__URL__%{url_effective}"];
    for (const [k, v] of Object.entries(opts.headers || {})) args.push("-H", `${k}: ${v}`);
    if (opts.method && opts.method.toUpperCase() !== "GET") args.push("-X", opts.method);
    if (opts.body != null) args.push("--data-raw", String(opts.body));
    args.push(u);
    const out = execFileSync("curl", args, { encoding: "utf8", maxBuffer: 128 * 1024 * 1024, timeout: 45000 });
    const si = out.lastIndexOf("\n__ST__");
    if (si === -1) return null;
    const body = out.slice(0, si);
    const tail = out.slice(si);
    const status = parseInt((tail.match(/__ST__(\d+)/) || [])[1] || "0", 10);
    const finalUrl = (tail.match(/__URL__(\S+)/) || [])[1] || u;
    return {
      ok: status >= 200 && status < 300,
      status, url: finalUrl, redirected: finalUrl !== u,
      headers: { get: () => null, entries: () => [][Symbol.iterator]() },
      text: async () => body,
      json: async () => JSON.parse(body),
    };
  } catch { return null; }
}

// fetch + Cloudflare/ağ hatası yedeği: 403 ya da fırlatma durumunda curl dene
async function fetchHttp(url, opts = {}) {
  try {
    const res = await fetch(url, opts);
    if (res.status === 403) {
      const shim = fetchRawViaCurl(url, opts);
      if (shim) return shim;
    }
    return res;
  } catch (err) {
    const shim = fetchRawViaCurl(url, opts);
    if (shim) return shim;
    throw err;
  }
}

// Metin gövdeli istek için curl yedeği (fetchText içinden çağrılır)
function fetchTextViaCurl(url, headers = {}, ms = 8000, method = "GET", body) {
  try {
    const { execFileSync } = require("child_process");
    const args = ["-sS", "-L", "--compressed",
      "--max-time", String(Math.ceil(ms / 1000)),
      "-w", "\n__CURLFINAL__%{url_effective}"];
    for (const [k, v] of Object.entries(headers || {})) args.push("-H", `${k}: ${v}`);
    if (method !== "GET" || body != null) {
      args.push("-X", method);
      if (body != null) args.push("--data-raw", String(body));
    }
    args.push(url);
    const out = execFileSync("curl", args, {
      encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: ms + 10000,
    });
    const idx = out.lastIndexOf("\n__CURLFINAL__");
    if (idx === -1 || !out.slice(0, idx).trim()) return null;
    return { text: out.slice(0, idx), finalUrl: out.slice(idx + 14).trim() || url };
  } catch { return null; }
}

async function fetchText(url, headers = {}, ms = 4000, method = "GET", body) {
  try {
    const res = await fetchHttp(url, {
      method,
      headers,
      body,
      redirect: "follow",
      signal: timeoutSignal(ms),
    });
    if (res.ok) return { text: await res.text(), finalUrl: res.url || url };
    // Cloudflare 403 -> curl ile tekrar dene
    if (res.status === 403) return fetchTextViaCurl(url, headers, Math.max(ms, 8000), method, body);
    return null;
  } catch {
    // ağ hatası (ETIMEDOUT vb.) -> curl ile tekrar dene
    return fetchTextViaCurl(url, headers, Math.max(ms, 8000), method, body);
  }
}

// URL'den "https://host" kısmını çıkarır
function originOf(url, fallback = "") {
  if (!url) return fallback;
  const m = String(url).trim().match(/^(https?:\/\/[^/?#]+)/i);
  return m ? m[1] : fallback;
}

// Göreli URL'yi base'e göre mutlaklaştırır
function absolutizeUrl(u, base) {
  u = (u || "").trim();
  if (!u) return "";
  if (u.startsWith("//")) return "https:" + u;
  if (u.startsWith("/")) return base.replace(/\/+$/, "") + u;
  if (!/^https?:\/\//i.test(u)) return base.replace(/\/+$/, "") + "/" + u;
  return u;
}

// HTML entity temizleme (secureData bazen &quot; geliyor)
function htmlUnescape(s) {
  let out = String(s || "");
  for (let i = 0; i < 3; i++) {
    const n = out
      .replace(/&amp;quot;/g, '"').replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&").replace(/&#39;/g, "'")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&apos;/g, "'");
    if (n === out) break;
    out = n;
  }
  return out;
}

// URL-safe dahil base64 çözümü
function b64decode(s) {
  if (!s) return "";
  const clean = String(s).trim().replace(/-/g, "+").replace(/_/g, "/");
  try {
    if (typeof Buffer !== "undefined") return Buffer.from(clean, "base64").toString("utf8");
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return typeof TextDecoder !== "undefined"
      ? new TextDecoder().decode(bytes)
      : decodeURIComponent(escape(bin));
  } catch { return ""; }
}

// SHA-256 -> 8 adet 32-bit word dizisi (NP_GATE PoW hesabı için)
function sha256Words(str) {
  if (CryptoJSLib) return CryptoJSLib.SHA256(str).words.slice(0, 8);
  const bytes = typeof Buffer !== "undefined" ? Buffer.from(str, "latin1") : str;
  const d = nodeCrypto.createHash("sha256").update(bytes).digest();
  const w = [];
  for (let i = 0; i < 8; i++) {
    w.push(((d[i * 4] << 24) | (d[i * 4 + 1] << 16) | (d[i * 4 + 2] << 8) | d[i * 4 + 3]) | 0);
  }
  return w;
}

// --- küçük parser yardımcıları (NP_GATE sökmek için) ---

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Açık konumdaki parantez/küme parantezinin dengeli kapanışını bulur
function matchBrace(text, openPos, openCh, closeCh) {
  let depth = 0, inStr = false, esc = false, quote = "";
  for (let i = openPos; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === quote) inStr = false;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { inStr = true; quote = c; continue; }
    if (c === openCh) depth++;
    else if (c === closeCh) { depth--; if (depth === 0) return i; }
  }
  return -1;
}

// Üst seviyede "a + b + c" ayrıştırma (parantez içini bölme)
function splitTopLevel(expr, sep) {
  const parts = [];
  let depth = 0, inStr = false, esc = false, quote = "", cur = "";
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (inStr) {
      cur += c;
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === quote) inStr = false;
      continue;
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; cur += c; continue; }
    if (c === "(" || c === "[" || c === "{") { depth++; cur += c; continue; }
    if (c === ")" || c === "]" || c === "}") { depth--; cur += c; continue; }
    if (c === sep && depth === 0) { parts.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

// Tırnaklı string literal'i çöz (\n \r \t \xNN \uNNNN kaçışlarıyla)
function unquoteString(tok) {
  const q = tok[0];
  if ((q !== '"' && q !== "'") || tok[tok.length - 1] !== q || tok.length < 2) return null;
  const s = tok.slice(1, -1);
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== "\\") { out += c; continue; }
    if (i + 1 >= s.length) break;
    const e = s[++i];
    if (e === "n") out += "\n";
    else if (e === "r") out += "\r";
    else if (e === "t") out += "\t";
    else if (e === "x" && i + 2 < s.length) {
      const v = parseInt(s.slice(i + 1, i + 3), 16);
      if (Number.isNaN(v)) out += e; else { out += String.fromCharCode(v); i += 2; }
    } else if (e === "u" && i + 4 < s.length) {
      const v = parseInt(s.slice(i + 1, i + 5), 16);
      if (Number.isNaN(v)) out += e; else { out += String.fromCharCode(v); i += 4; }
    } else out += e;
  }
  return out;
}

// "str", 'str', sayı, String.fromCharCode(...) veya bilinen var -> literal değer
function evalLiteral(token, vars) {
  token = token.trim();
  if (!token) return null;
  if (/^["']/.test(token)) return unquoteString(token);
  if (/^-?(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?)$/.test(token)) return String(Number(token));
  const fc = token.match(/^String\.fromCharCode\(([^)]+)\)$/);
  if (fc) {
    const codes = fc[1].split(",").map(s => Number(s.trim())).filter(Number.isFinite);
    return codes.length ? String.fromCharCode(...codes) : null;
  }
  if (vars && Object.prototype.hasOwnProperty.call(vars, token)) return vars[token];
  return null;
}

// Üst seviyede "+" ile birleşen ifadeyi çözer: "a" + b + String.fromCharCode(..)
function evalExpr(expr, vars) {
  const parts = splitTopLevel(expr, "+");
  if (!parts.length) return null;
  let out = "";
  for (const p of parts) {
    const v = evalLiteral(p, vars);
    if (v === null) return null;
    out += v;
  }
  return out;
}

// pos'tan itibaren deyim sonunu bul (; , } veya satır sonu — derinlik 0'da)
function stmtEnd(text, pos) {
  let depth = 0, quote = null, esc = false;
  for (let i = pos; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === quote) quote = null; continue; }
    if (c === "'" || c === '"') quote = c;
    else if (c === "(") depth++;
    else if (c === ")" && depth > 0) depth--;
    else if (depth === 0 && (c === ";" || c === "," || c === "\n" || c === "}")) return i;
  }
  return text.length;
}

// Gövdedeki `var/let/const x = <ifade>` atamalarını toplar
// (string literal, String.fromCharCode, başka var'larla + birleştirme dahil)
function collectVarLiterals(body) {
  const vars = {};
  const rx = /(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=/g;
  let m;
  while ((m = rx.exec(body))) {
    let name = m[1];
    let pos = m.index + m[0].length;
    while (name) {
      const end = stmtEnd(body, pos);
      const val = evalExpr(body.slice(pos, end).trim(), vars);
      if (val !== null) vars[name] = val;
      // "var a=1, b=2" çoklu bildirimi
      if (end < body.length && body[end] === ",") {
        const nm = body.slice(end + 1).match(/^\s*([A-Za-z_$][\w$]*)\s*=/);
        if (nm) { name = nm[1]; pos = end + 1 + nm[0].length; rx.lastIndex = pos; continue; }
      }
      break;
    }
  }
  return vars;
}

// =====================================================================
// [2] AYARLAR — tüm URL / domain / key yapılandırması TEK YERDE
// ---------------------------------------------------------------------
//   PROVIDER_DOMAIN    : kaynak sitenin güncel adresi. Domain değişirse
//                        SADECE bu satırı güncelle (ya da CUSTOM_DOMAINS_URL).
//   CUSTOM_DOMAINS_URL : opsiyonel — kendi domains.json URL'in.
//                        Kabul edilen formatlar:
//                          {"roger":"https://..."}
//                          {"data":{"domains":{"roger":"https://..."}}}
//   TMDB_BASE/KEYS     : tmdbId -> imdbId çözümü için TMDB API.
//                        Kendi key'ini en başa ekle (ücretsiz:
//                        themoviedb.org -> Settings -> API).
//   PLAYER_ORIGIN      : iframe origin'i çözülemezse yedek Referer/Origin.
//   PLAYER_HOSTS/SUBS  : oynatıcı hostları + mirror deneme subdomain'leri
//                        (iframe.php / nm.php / nsub.php bu hostlarda).
// =====================================================================

const PROVIDER_DOMAIN = "https://roketdizi.life";
const CUSTOM_DOMAINS_URL = "";

const TMDB_BASE = "https://api.themoviedb.org/3";
const TMDB_KEYS = [
  // "SENIN_TMDB_KEYIN_BURAYA",
  "a2f888b27315e62e471b2d587048f32e",
  "68e094699525b18a70bab2f86b1fa706",
  "246ec6ffbbd6c05d76ad714241e3dcd1",
  "1865f43a0549ca50d341dd9ab8b29f49",
];

const PLAYER_ORIGIN = "https://pichive.online";
const PLAYER_HOSTS = ["pichive.online", "dplayer82.site"];
const PLAYER_SUBS = ["four", "sn"];

// PLAYER_HOSTS'tan türetilmiş regex'ler — host ekleyince otomatik güncellenir.
// "pichive.online"->"pichive", "dplayer82.site"->"dplayer" (sondaki rakamlar
// değişebilir: dplayer82/dplayer99 aynı ailedir sayılır)
const PLAYER_FAMILIES = PLAYER_HOSTS.map(h => h.split(".")[0].replace(/\d+$/, ""));
const PLAYER_HOST_RE = new RegExp(PLAYER_FAMILIES.join("|") + "|iframe\\.php", "i");
const PLAYER_PREF_RE = new RegExp(
  PLAYER_SUBS.map(s => s + "\\.(?:" + PLAYER_FAMILIES.join("|") + ")").join("|"), "i");

const DOMAINS_CACHE_TTL = 5 * 60 * 1000;

const configState = { cachedDomain: null, lastFetchTime: 0, inflight: null };

// CUSTOM_DOMAINS_URL doluysa oradan "roger" anahtarını çek (5 dk cache)
async function fetchCustomDomain(providerId) {
  if (!CUSTOM_DOMAINS_URL || !CUSTOM_DOMAINS_URL.startsWith("http")) return null;
  const now = Date.now();
  if (configState.cachedDomain !== null && now - configState.lastFetchTime < DOMAINS_CACHE_TTL) {
    return configState.cachedDomain;
  }
  if (configState.inflight) return configState.inflight;
  configState.inflight = (async () => {
    try {
      const res = await fetchHttp(CUSTOM_DOMAINS_URL, { signal: timeoutSignal(4000) });
      const json = await res.json();
      const domains = (json && json.data && json.data.domains) || json.domains || json;
      const d = domains && domains[providerId];
      configState.cachedDomain = typeof d === "string" && d.startsWith("http") ? d.replace(/\/+$/, "") : null;
      configState.lastFetchTime = Date.now();
      if (configState.cachedDomain) log("Config", "Domain custom config'den alındı: " + configState.cachedDomain);
      return configState.cachedDomain;
    } catch { return configState.cachedDomain; }
    finally { configState.inflight = null; }
  })();
  return configState.inflight;
}

// "roger" -> "https://roketdizi.life" (custom URL > sabit sırası)
async function getProviderDomain(providerId) {
  const custom = await fetchCustomDomain(providerId);
  if (custom) return custom;
  return PROVIDER_DOMAIN;
}

// =====================================================================
// [3] TMDB: tmdbId -> imdbId çözümü
//     GET api.themoviedb.org/3/{movie|tv}/{id}/external_ids?api_key=...
// =====================================================================

const imdbCache = new Map();

async function tmdbGet(path) {
  for (const key of TMDB_KEYS) {
    try {
      const res = await fetchHttp(TMDB_BASE + "/" + path + (path.includes("?") ? "&" : "?") + "api_key=" + key, {
        signal: timeoutSignal(4000),
      });
      if (res.ok) return await res.json();
      if (res.status === 404) return null;
    } catch {}
  }
  return null;
}

async function resolveImdbId(tmdbId, mediaType) {
  let id = String(tmdbId || "").replace(/^tmdb:/i, "").trim();
  if (id.startsWith("tt")) return id.split(":")[0];
  const type = mediaType === "tv" || mediaType === "series" || mediaType === "dizi" ? "tv" : "movie";
  const num = parseInt(id.split(":")[0], 10);
  if (!num) return null;
  const ck = type + ":" + num;
  if (imdbCache.has(ck)) return imdbCache.get(ck);
  const data = await tmdbGet(type + "/" + num + "/external_ids");
  const imdb = data && typeof data.imdb_id === "string" ? data.imdb_id : null;
  if (imdbCache.size >= 250) imdbCache.delete(imdbCache.keys().next().value);
  imdbCache.set(ck, imdb);
  return imdb;
}

// Girdi esnekliği: 550 | "tmdb:550" | "series:37854:1:1" | {id,type,season,episode}
function parseRequest(id, type, season, episode) {
  if (id && typeof id === "object") {
    season = id.season ?? id.seasonNum ?? season;
    episode = id.episode ?? id.episodeNum ?? episode;
    type = id.type || id.mediaType || type;
    id = id.id || id.tmdbId || id.imdbId || "";
  }
  let s = String(id || "").trim().replace(/^tmdb:/i, "");
  const parts = s.split(":");
  if (["series", "tv", "show", "dizi"].includes(parts[0])) { parts.shift(); type = "tv"; }
  else if (["movie", "film"].includes(parts[0])) { parts.shift(); type = "movie"; }
  const tmdbId = (parts[0] || "").trim();
  if (parts.length >= 3) {
    const se = parseInt(parts[1], 10), ep = parseInt(parts[2], 10);
    if (!isNaN(se)) season = se;
    if (!isNaN(ep)) episode = ep;
  }
  const isTv = ["tv", "series", "show", "dizi"].includes(String(type || "").toLowerCase().trim());
  return {
    tmdbId,
    mediaType: isTv ? "tv" : "movie",
    isTv,
    season: isNaN(parseInt(season, 10)) ? 1 : parseInt(season, 10),
    episode: isNaN(parseInt(episode, 10)) ? 1 : parseInt(episode, 10),
    startTime: Date.now(),
  };
}

// Çok büyük ID'ler (AniList/videolar gibi sanal ID'ler) atlanır
function isVirtualId(tmdbId) {
  const n = parseInt(String(tmdbId).replace(/^tmdb:/i, "").split(":")[0], 10);
  return Number.isFinite(n) && n >= 900000000;
}

// =====================================================================
// [4] KRİPTO — siteden gelen şifreli verilerin çözümü
// ---------------------------------------------------------------------
//  a) /api/bg/searchContent cevabı:
//     Yanıt gövdesi base64 görünümlü -> AES-256-CBC
//     key = "9bYMCNQiWsXIYFWYAu7EkdsSbmGBTyUI" (UTF-8), iv = 16 sıfır byte
//
//  b) Sayfa içi "secureData" / iframe {ciphertext, iv, salt} + "k" parolası:
//     key = PBKDF2-HMAC-SHA512(pass, salt, iter:999, 32 bayt), AES-CBC(iv)
// =====================================================================

const SEARCH_AES_KEY = "9bYMCNQiWsXIYFWYAu7EkdsSbmGBTyUI";
const SEARCH_AES_IV = typeof Buffer !== "undefined" ? Buffer.alloc(16, 0) : new Uint8Array(16);

// a) Sabit anahtarlı AES-CBC (searchContent yanıtı)
function decryptSearchPayload(b64) {
  if (!b64) return "";
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, "");
  if (!clean) return "";
  const tryDec = (dataB64) => {
    try {
      if (CryptoJSLib) {
        const res = CryptoJSLib.AES.decrypt(
          CryptoJSLib.lib.CipherParams.create({ ciphertext: CryptoJSLib.enc.Base64.parse(dataB64) }),
          CryptoJSLib.enc.Utf8.parse(SEARCH_AES_KEY),
          {
            iv: CryptoJSLib.lib.WordArray.create([0, 0, 0, 0], 16),
            mode: CryptoJSLib.mode.CBC,
            padding: CryptoJSLib.pad.Pkcs7,
          }
        );
        const txt = res.toString(CryptoJSLib.enc.Utf8);
        return txt && txt.trim() ? txt : null;
      }
      if (!nodeCrypto || !nodeCrypto.createDecipheriv) return null;
      const key = Buffer.from(SEARCH_AES_KEY, "utf8");
      const dec = nodeCrypto.createDecipheriv("aes-256-cbc", key, SEARCH_AES_IV);
      dec.setAutoPadding(false);
      let out = Buffer.concat([dec.update(Buffer.from(dataB64, "base64")), dec.final()]);
      // PKCS7 padding elle
      const pad = out[out.length - 1];
      if (pad > 0 && pad <= 16) out = out.subarray(0, out.length - pad);
      const txt = out.toString("utf8");
      return txt && txt.trim() ? txt : null;
    } catch { return null; }
  };
  let r = tryDec(clean);
  if (r) return r;
  // Başarısızsa 64'ün katına kırpıp tekrar dene
  const cut = Math.floor(clean.length / 64) * 64;
  if (cut >= 64) return tryDec(clean.substring(0, cut)) || "";
  return "";
}

// b) {ciphertext, iv, salt} + parola ile AES-CBC çözümü
//    Orijinal: CryptoJS PBKDF2(pass, salt, {keySize:8, iterations:999, hasher:SHA512})
//    -> key = PBKDF2-HMAC-SHA512(parola, hex salt, 999 iter, 32 bayt)
function decryptSecureBlob(blobJson, passphrase) {
  try {
    const blob = typeof blobJson === "string" ? JSON.parse(htmlUnescape(blobJson)) : blobJson;
    if (!blob || !blob.ciphertext || !blob.iv || !blob.salt) return null;
    const isHexCt = /^[0-9a-fA-F]+$/.test(blob.ciphertext);
    if (CryptoJSLib) {
      const salt = CryptoJSLib.enc.Hex.parse(blob.salt);
      const iv = CryptoJSLib.enc.Hex.parse(blob.iv);
      const ct = isHexCt
        ? CryptoJSLib.enc.Hex.parse(blob.ciphertext)
        : CryptoJSLib.enc.Base64.parse(blob.ciphertext);
      const key = CryptoJSLib.PBKDF2(passphrase, salt, {
        keySize: 8, iterations: 999, hasher: CryptoJSLib.algo.SHA512,
      });
      const res = CryptoJSLib.AES.decrypt(
        CryptoJSLib.lib.CipherParams.create({ ciphertext: ct }), key,
        { iv, mode: CryptoJSLib.mode.CBC, padding: CryptoJSLib.pad.Pkcs7 }
      );
      return res.toString(CryptoJSLib.enc.Utf8) || null;
    }
    if (!nodeCrypto || !nodeCrypto.pbkdf2Sync || !nodeCrypto.createDecipheriv) return null;
    const salt = Buffer.from(blob.salt, "hex");
    const iv = Buffer.from(blob.iv, "hex");
    const key = nodeCrypto.pbkdf2Sync(passphrase, salt, 999, 32, "sha512");
    // ciphertext hex ya da base64 gelebilir
    const ct = isHexCt ? Buffer.from(blob.ciphertext, "hex") : Buffer.from(blob.ciphertext, "base64");
    const dec = nodeCrypto.createDecipheriv("aes-256-cbc", key, iv);
    return Buffer.concat([dec.update(ct), dec.final()]).toString("utf8");
  } catch { return null; }
}

// =====================================================================
// [5] SİTE API'Sİ — imdbId ile içerik arama
// ---------------------------------------------------------------------
//  Üç strateji (sırayla):
//   1) POST {base}/api/bg/searchContent?searchterm={imdb}   (gövde boş)
//      -> {response: "<AES-b64>"} -> decryptSearchPayload -> RelatedResults
//   2) POST {base}/api/mj  body:{action:"searchContent", params:[imdb]}
//   3) POST {base}/api/mj  body:{action:"getBrowseTitles",
//            params:[imdb, "film"|"dizi", null×6, "rec", 1, 8]}
//  Ortak çıktı: { slug: "fight-club", title: "Fight Club" }
// =====================================================================

const apiHeaders = (base, ua) => ({
  "User-Agent": ua,
  Referer: base + "/",
  Origin: base,
  "Content-Type": "application/json",
});

// Arama sonuç listesinden imdb eşleşen slug çıkarır
function pickSlugFromResults(items, imdbId, isTv) {
  if (!Array.isArray(items)) return null;
  const found = items.find(it => {
    if ((it.object_related_imdb_id || it.imdb_id || it.imdbId || it.imdb) !== imdbId) return false;
    const slug = String(it.used_slug || it.slug || "").replace(/^\/+/, "");
    // film ararken dizi/, dizi ararken film/ slug'ını ele
    return (!isTv || !slug.startsWith("film/")) && (!!isTv || !slug.startsWith("dizi/"));
  });
  if (found && (found.used_slug || found.slug)) {
    return { slug: found.used_slug || found.slug, title: found.object_name || found.title || found.name || "İçerik" };
  }
  return null;
}

// Strateji 3: getBrowseTitles
async function searchViaBrowse(base, imdbId, isTv, ua) {
  try {
    const res = await fetchHttp(base + "/api/mj", {
      method: "POST",
      headers: apiHeaders(base, ua),
      body: JSON.stringify({
        action: "getBrowseTitles",
        params: [imdbId, isTv ? "dizi" : "film", null, null, null, null, null, "rec", 1, 8],
      }),
      signal: timeoutSignal(4000),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const items = Array.isArray(json?.result?.items) ? json.result.items : [];
    const hit = items.find(it => {
      const slug = String(it.slug || it.url || it.used_slug || "").replace(/^\/+/, "");
      return !!slug && (!isTv || (!slug.startsWith("film/") && it.kind !== "film" && it.title_type !== "movie"))
        && (!!isTv || (!slug.startsWith("dizi/") && it.kind !== "dizi" && it.title_type !== "series"));
    });
    return hit ? { slug: String(hit.slug || hit.url || hit.used_slug).replace(/^\/+/, ""), title: hit.title || hit.original_title || hit.object_name || "İçerik" } : null;
  } catch { return null; }
}

// Strateji 2: /api/mj action=searchContent
async function searchViaMjApi(base, imdbId, isTv, ua) {
  try {
    const res = await fetchHttp(base + "/api/mj", {
      method: "POST",
      headers: apiHeaders(base, ua),
      body: JSON.stringify({ action: "searchContent", params: [imdbId] }),
      signal: timeoutSignal(4000),
    });
    if (!res.ok) return await searchViaBrowse(base, imdbId, isTv, ua);
    const json = await res.json();
    if (json?.ok === false) return await searchViaBrowse(base, imdbId, isTv, ua);
    const arr = Array.isArray(json?.result) ? json.result : Array.isArray(json) ? json : [];
    return pickSlugFromResults(arr, imdbId, isTv) || (await searchViaBrowse(base, imdbId, isTv, ua));
  } catch { return await searchViaBrowse(base, imdbId, isTv, ua); }
}

// Strateji 1: /api/bg/searchContent (şifreli yanıt döner)
async function searchViaBgApi(base, imdbId, isTv, ua) {
  try {
    const res = await fetchHttp(base + "/api/bg/searchContent?searchterm=" + encodeURIComponent(imdbId), {
      method: "POST",
      headers: apiHeaders(base, ua),
      signal: timeoutSignal(4000),
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text) return null;
    let decoded = null;
    try {
      const j = JSON.parse(text);
      decoded = j && j.response ? decodeSecureData(j.response) : j;
    } catch {
      decoded = decodeSecureData(text);
    }
    const arr = Array.isArray(decoded) ? decoded : Array.isArray(decoded?.result) ? decoded.result : [];
    return pickSlugFromResults(arr, imdbId, isTv);
  } catch { return null; }
}

async function searchContentOnSite(base, imdbId, isTv, ua, preferMj) {
  if (base.includes("asyawatch")) {
    return (await searchViaBrowse(base, imdbId, isTv, ua))
        || (await searchViaMjApi(base, imdbId, isTv, ua))
        || (await searchViaBgApi(base, imdbId, isTv, ua));
  }
  if (preferMj) {
    return (await searchViaMjApi(base, imdbId, isTv, ua))
        || (await searchViaBgApi(base, imdbId, isTv, ua));
  }
  return (await searchViaBgApi(base, imdbId, isTv, ua))
      || (await searchViaMjApi(base, imdbId, isTv, ua));
}

// =====================================================================
// [6] İÇERİK SAYFASI + secureData ÇIKARMA / ÇÖZME
// ---------------------------------------------------------------------
//  Sayfa HTML'i içinde:  secureData: "<uzun string>"
//  Bu string şunlardan biri: düz JSON | base64(JSON) | AES-CBC(sabit key)
//  Çözümü -> { RelatedResults: { getEpisodeSources, getSerieEpisodeSources,
//             getMoviePartsById, getMoviePartSourcesById_{partId}, ... } }
// =====================================================================

// HTML'de "secureData" anahtarının string değerini bulur (>50 karakter)
function extractSecureData(html) {
  if (!html) return null;
  let pos = 0;
  while ((pos = html.indexOf("secureData", pos)) !== -1) {
    const colon = html.indexOf(":", pos);
    if (colon !== -1 && colon - pos < 30) {
      let q = '"';
      let qPos = html.indexOf('"', colon);
      const qPos2 = html.indexOf("'", colon);
      if (qPos === -1 || (qPos2 !== -1 && qPos2 < qPos)) { qPos = qPos2; q = "'"; }
      if (qPos !== -1 && qPos - colon < 15) {
        const end = html.indexOf(q, qPos + 1);
        if (end !== -1) {
          const val = html.substring(qPos + 1, end);
          if (val.length > 50) return val;
        } else {
          const raw = html.substring(qPos + 1, qPos + 80001).replace(/[^A-Za-z0-9+/]/g, "");
          if (raw.length > 200) return raw;
        }
      }
    }
    pos += 10;
  }
  return null;
}

// "k": "pass" + file: av("...") kalıbındaki şifreli dosya URL'si
function decodeAvFile(html) {
  try {
    const km = html.match(/k:\s*["']([^'"]+)["']/);
    const fm = html.match(/file\s*:\s*av\(["']([^'"]+)["']\)/)
      || html.match(/sources\s*:\s*\[\s*\{\s*file\s*:\s*av\(["']([^'"]+)["']\)/);
    if (!km || !fm) return null;
    const key = b64decode(km[1]);
    const enc = b64decode(fm[1].split("").reverse().join(""));
    let out = "";
    for (let i = 0; i < enc.length; i++) {
      const k = key[i % key.length];
      out += String.fromCharCode(enc.charCodeAt(i) - (k.charCodeAt(0) % 5 + 1));
    }
    const url = b64decode(out);
    return /^https?:\/\//.test(url) ? url : null;
  } catch { return null; }
}

// Ham metni RelatedResults JSON'una çevirmeye çalışır
function normalizeToRelatedResults(text) {
  if (!text) return null;
  const obj = { RelatedResults: {} };
  let any = false;
  for (const key of ["getEpisodeSources", "getSerieEpisodeSources", "getMoviePartsById"]) {
    const arr = extractArrayAfter(text, '"' + key + '"');
    if (arr && arr.length) { obj.RelatedResults[key] = { result: arr }; any = true; }
  }
  return any ? obj : null;
}

// "anahtar" kelimesinden sonra gelen ilk JSON dizisini dengeli parantezle çıkarır
function extractArrayAfter(text, key) {
  const ki = text.indexOf(key);
  if (ki === -1) return null;
  const start = text.indexOf("[", ki + key.length);
  if (start === -1 || start - (ki + key.length) > 20) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "[") depth++;
    else if (c === "]" && --depth === 0) {
      try { const a = JSON.parse(text.substring(start, i + 1)); return Array.isArray(a) ? a : null; }
      catch { return null; }
    }
  }
  return null;
}

// iframe sayfası gövdesindeki gömülü JSON'u (ciphertext/rawSources/sources)
// RelatedResults formatına dönüştürür
function embeddedJsonToRelatedResults(raw) {
  if (!raw || (!raw.includes("ciphertext") && !raw.includes("rawSources") && !raw.includes("sources"))) return null;
  try {
    const t = raw.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    const wrap = (result, lang = "") => JSON.stringify({
      RelatedResults: {
        getEpisodeSources: { result },
        getMoviePartsById: { result: [{ id: 1, language_name: lang }] },
        getMoviePartSourcesById_1: { result },
      },
    });
    // a) ciphertext + iv + salt + k -> AES çöz -> iframe URL
    const cm = t.match(/"ciphertext"\s*:\s*"([^"]+)"\s*,\s*"iv"\s*:\s*"([0-9a-fA-F]+)"\s*,\s*"salt"\s*:\s*"([0-9a-fA-F]+)"[\s\S]{0,180}?"k"\s*:\s*"([^"]+)"/);
    if (cm) {
      const [, ciphertext, iv, salt, k] = cm;
      const dec = decryptSecureBlob({ ciphertext, iv, salt }, k);
      if (dec) {
        const sm = t.match(/"sources"\s*:\s*\[([\s\S]*?)\]\s*,\s*"language"\s*:\s*"([^"]*)"/);
        let hasDub = false, hasAlt = false;
        const langName = sm?.[2] || "Türkçe Altyazı";
        if (sm?.[1]) {
          try {
            for (const s of JSON.parse("[" + sm[1] + "]")) {
              const lbl = String(s.label || "").toLowerCase();
              if (lbl.includes("fragman")) continue;
              if (s.dub === true || lbl.includes("dub")) hasDub = true;
              if (s.dub === false || lbl.includes("alt")) hasAlt = true;
            }
          } catch {}
        }
        const language_name = hasDub && hasAlt ? "Dublaj & Altyazı" : hasDub ? "Türkçe Dublaj" : langName;
        return wrap([{ source_name: "Pichive", language_name, source_content: dec }], language_name);
      }
    }
    // b) rawSources
    if (t.includes('"rawSources":')) {
      const arr = extractArrayAfter(t, '"rawSources":');
      const ok = arr && arr.filter(x => x && (x.source_content || x.source_url));
      if (ok && ok.length) return wrap(ok);
    }
    // c) sources
    if (t.includes('"sources":')) {
      const arr = extractArrayAfter(t, '"sources":');
      const ok = arr && arr
        .filter(x => x && !x.trailer && (x.src || x.source_content || x.source_url))
        .map(x => ({
          source_name: x.name || x.source_name || "Pichive",
          language_name: x.langLabel || x.language_name ||
            (String(x.lang || "").toLowerCase() === "dub" ? "Türkçe Dublaj" : "Türkçe Altyazı"),
          source_content: x.src || x.source_content || x.source_url,
        }));
      if (ok && ok.length) return wrap(ok);
    }
    return null;
  } catch { return null; }
}

// secureData stringini zincir halinde çözer:
// düz JSON -> base64(JSON|RelatedResults) -> AES-CBC sabit key -> base64 tekrar
function decodeSecureData(raw) {
  if (!raw || typeof raw !== "string") return null;
  const s = raw.trim();
  const tryJsonOrRelated = (txt) => {
    if (!txt) return null;
    if (txt.startsWith("{") || txt.startsWith("[")) {
      try { return JSON.parse(txt); } catch {}
    }
    return normalizeToRelatedResults(txt);
  };
  if (s.startsWith("{") || s.startsWith("[")) {
    try { return JSON.parse(s); } catch {}
  }
  if (/^(ey|Wy|Ww)/.test(s)) {
    const b = tryJsonOrRelated(b64decode(s));
    if (b) return b;
  }
  const dec = tryJsonOrRelated(decryptSearchPayload(s));
  if (dec) return dec;
  return tryJsonOrRelated(b64decode(s));
}

// =====================================================================
// [7] SAYFA ÇEKME — film / bölüm URL kalıpları
// ---------------------------------------------------------------------
//  Film : {base}/film/{slug}
//  Dizi : {base}/dizi/{slug}/sezon-{S}/bolum-{B}
//         yedek kalıplar: {base}/{slug}-{S}-sezon-{B}-bolum,
//                         {base}/bolum/{slug}-{S}x{B}, slug varyantları
// =====================================================================

// Sayfayı çekip secureData / gömülü RelatedResults çıkarır
async function fetchPageSecure(url, base, ua, ms = 4000) {
  try {
    const got = await fetchText(url, { "User-Agent": ua, Referer: base + "/" }, ms);
    if (!got) return null;
    const secure = extractSecureData(got.text) || embeddedJsonToRelatedResults(got.text);
    if (secure) return { url: got.finalUrl, html: got.text, secureData: secure };
  } catch {}
  return null;
}

// Promise.any yedeği: ilk başarılı sonucu döndürür
function firstSuccess(promises) {
  if (!promises.length) return Promise.resolve(null);
  return new Promise(resolve => {
    let done = false, finished = 0;
    const tick = () => { if (!done && ++finished === promises.length) { done = true; resolve(null); } };
    for (const p of promises) {
      Promise.resolve(p).then(v => { if (!done && v) { done = true; resolve(v); return; } tick(); }, tick);
    }
  });
}

async function fetchSeriesPage(base, slug, season, episode, ua) {
  const clean = slug.replace(/^\/?(dizi\/)?/, "").replace(/\/$/, "");
  const suffix = clean.match(/-[a-z]\d+$/i)?.[0] || "";
  const bare = clean.replace(/-[a-z]\d+$/i, "");
  const main = base + "/dizi/" + clean + "/sezon-" + season + "/bolum-" + episode;
  const got = await fetchPageSecure(main, base, ua, 4000);
  if (got) return got;
  const alts = [
    bare !== clean ? base + "/dizi/" + bare + "/sezon-" + season + "/bolum-" + episode : null,
    suffix ? base + "/dizi/" + bare + "/sezon-" + season + "/bolum-" + episode + suffix : null,
    base + "/" + bare + "-" + season + "-sezon-" + episode + "-bolum",
    suffix ? base + "/" + bare + "-" + season + "-sezon-" + episode + "-bolum" + suffix : null,
    base + "/bolum/" + bare + "-" + season + "x" + episode,
  ].filter((u, i, a) => u && u !== main && a.indexOf(u) === i);
  const hit = await firstSuccess(alts.map(u => fetchPageSecure(u, base, ua, 4000)));
  if (hit) return hit;
  // Son çare: dizi ana sayfasından bölüm slug'ı bul
  try {
    const seriePage = await fetchPageSecure(base + "/" + slug.replace(/^\/?/, ""), base, ua, 4000);
    if (seriePage) {
      const decoded = decodeSecureData(seriePage.secureData);
      const seasons = (decoded?.RelatedResults || decoded?.content?.result?.RelatedResults || {})
        .getSerieSeasonAndEpisodes?.result || decoded?.seasons || [];
      let epSlug = null;
      for (const s of seasons) {
        if (Number(s.season_no) === season && Number(s.episode_no) === episode) { epSlug = s.used_slug || s.slug; break; }
        if (Number(s.season_no) === season && Array.isArray(s.episodes)) {
          const e = s.episodes.find(x => Number(x.episode_no) === episode);
          if (e) { epSlug = e.used_slug || e.slug; break; }
        }
      }
      if (epSlug) {
        return await fetchPageSecure(base + "/" + epSlug.replace(/^\/?/, ""), base, ua, 4000);
      }
    }
  } catch {}
  return null;
}

async function fetchMoviePage(base, slug, ua) {
  const clean = slug.replace(/^\/?(film\/)?/, "").replace(/\/$/, "");
  const bare = clean.replace(/-[a-z]\d+$/i, "");
  const main = slug.startsWith("film/") ? base + "/" + slug : base + "/film/" + clean;
  const got = await fetchPageSecure(main, base, ua, 4000);
  if (got) return got;
  for (const u of [base + "/" + slug.replace(/^\/?/, ""), base + "/film/" + bare]
    .filter((u, i, a) => u !== main && a.indexOf(u) === i)) {
    const alt = await fetchPageSecure(u, base, ua, 4000);
    if (alt) return alt;
  }
  return null;
}

// =====================================================================
// [8] OYNATICI ÇÖZÜMLEME — pichive / dplayer82 iframe.php
// ---------------------------------------------------------------------
//  iframe.php?v=ID sayfası içindekiler:
//   a) window.NP_CONFIG = { sources:[{master,kind,title}], subtitles[], gate:{n,b} }
//      gate = proof-of-work: sha256(n + ":" + i) word'ü koşulu sağlayana dek
//      brute-force; bulunan i -> "&p="+i master/alts URL sonuna eklenir.
//      NP_GATE fonksiyonu sayfada obfuscate tanımlı -> parametreleri regex ile
//      sökülür (radix, kelime indeksi, shift, maske, hedef).
//   b) openPlayer("id") -> {origin}/source2.php?v=id -> playlist[].sources[].file
//      ("m.php" -> "master.m3u8")
//   c) file: av("b64") + k:"b64key" -> decodeAvFile
//   d) düz regex .m3u8
// =====================================================================

// NP_GATE fonksiyon gövdesini söker: hangi parçalar birleştiriliyor,
// hangi radix/toString, hangi word/shift/mask/target kullanılıyor
function parseGateFunction(html, nParam, bitParam) {
  const m = html.match(/window\.NP_GATE\s*=\s*function\s*\(([^)]*)\)\s*\{/);
  if (!m || m.index === undefined) return null;
  const bodyStart = m.index + m[0].length - 1;
  const bodyEnd = matchBrace(html, bodyStart, "{", "}");
  if (bodyEnd === -1) return null;
  const body = html.slice(bodyStart + 1, bodyEnd);
  const params = m[1].split(",").map(s => s.trim()).filter(Boolean);
  const nArg = params[0] || "";
  const helperArg = params[1] || "";
  const vars = collectVarLiterals(body);

  // .toString(radix) veya String(x) kullanan sayaç değişkeni
  let radix = 36, counterVar = "", convVar = "";
  let mm = body.match(/(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\.toString\(\s*(0x[0-9a-fA-F]+|\d+)\s*\)/);
  if (mm) { convVar = mm[1]; counterVar = mm[2]; radix = Number(mm[3]) || 36; }
  else {
    mm = body.match(/(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*String\(\s*([A-Za-z_$][\w$]*)\s*\)/);
    if (mm) { convVar = mm[1]; counterVar = mm[2]; radix = 10; }
    else {
      const r = body.match(/\.toString\(\s*(0x[0-9a-fA-F]+|\d+)\s*\)/);
      if (r) radix = Number(r[1]) || 36;
      const f = body.match(/for\s*\(\s*(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=/);
      if (f) { counterVar = f[1]; convVar = counterVar; }
    }
  }

  let wordIdx = 3, shift = null, mask = (1 << (bitParam || 12)) - 1, target = 0, segments = null;

  // helper fonksiyonunun çağrı kalıbını bul: helper(...) [i] ??? == target
  if (helperArg) {
    const callRe = new RegExp("(?:^|[^A-Za-z0-9_$])" + escapeRe(helperArg) + "\\s*\\(");
    const cm = callRe.exec(body);
    if (cm) {
      const argStart = cm.index + cm[0].length - 1;
      const argEnd = matchBrace(body, argStart, "(", ")");
      if (argEnd !== -1) {
        const argsStr = body.slice(argStart + 1, argEnd);
        const before = body.slice(0, cm.index);
        const after = body.slice(argEnd + 1).match(/^\s*\[\s*(\d+)\s*\]([^;{}]*?)(?:===?\s*(-?(?:0x[0-9a-fA-F]+|\d+))|\)\s*(?:return\b|\{))/);
        if (after) {
          wordIdx = parseInt(after[1], 10);
          const expr = after[2] || "";
          const sh = expr.match(/>>>\s*(0x[0-9a-fA-F]+|\d+)/);
          const an = expr.match(/&\s*(0x[0-9a-fA-F]+|\d+)/);
          shift = sh ? Number(sh[1]) : null;
          mask = an ? Number(an[1]) : shift !== null ? null : (1 << (bitParam || 12)) - 1;
          if (after[3] !== undefined) target = Number(after[3]);
          else {
            const tb = before.match(/(-?(?:0x[0-9a-fA-F]+|\d+))\s*===?\s*\(*\s*$/);
            if (tb) target = Number(tb[1]);
          }
        }
        // argüman listesini parçala: literal / sayaç ("yak") / n ("lit")
        const args = splitTopLevel(argsStr, "+");
        const segs = []; let allLit = true, hasCounter = false;
        for (const a of args) {
          if (convVar && a === convVar) { segs.push({ kind: "yak" }); hasCounter = true; continue; }
          if (counterVar && a === counterVar) { segs.push({ kind: "yak" }); hasCounter = true; continue; }
          if (counterVar) {
            const t = a.match(new RegExp("^" + escapeRe(counterVar) + "\\.toString\\(\\s*(0x[0-9a-fA-F]+|\\d+)\\s*\\)$"));
            if (t) { radix = Number(t[1]) || 36; segs.push({ kind: "yak" }); hasCounter = true; continue; }
            if (new RegExp("^String\\(\\s*" + escapeRe(counterVar) + "\\s*\\)$").test(a)) {
              radix = 10; segs.push({ kind: "yak" }); hasCounter = true; continue;
            }
          }
          if (nArg && a === nArg) { segs.push({ kind: "lit", value: nParam }); continue; }
          const lit = evalLiteral(a, vars);
          if (lit !== null) { segs.push({ kind: "lit", value: lit }); continue; }
          allLit = false; break;
        }
        if (allLit && hasCounter) segments = mergeLitSegments(segs);
      }
    }
  }
  if (!segments) {
    // Fallback: "<literal>" + counter kalıbı tahmini
    const firstLit = Object.values(vars)[0] || "t0_vKEBzVa";
    const sep = body.match(/\+\s*["']([^"']*)["']\s*\+/);
    segments = [
      { kind: "lit", value: firstLit + nParam + (sep ? sep[1] : ".") },
      { kind: "yak" },
    ];
    const p1 = body.match(/\[(\d+)\]\s*&\s*(0x[0-9a-fA-F]+|\d+)\s*\)\s*===?\s*(-?(?:0x[0-9a-fA-F]+|\d+))/);
    const p2 = body.match(/\[(\d+)\]\s*>>>\s*(0x[0-9a-fA-F]+|\d+)\s*\)?\s*===?\s*(-?(?:0x[0-9a-fA-F]+|\d+))/);
    if (p1) { wordIdx = parseInt(p1[1], 10); mask = Number(p1[2]); shift = null; target = Number(p1[3]); }
    else if (p2) { wordIdx = parseInt(p2[1], 10); shift = Number(p2[2]); mask = null; target = Number(p2[3]); }
  }
  return { segments, radix, wordIdx, shift, mask, target };
}

function mergeLitSegments(segs) {
  const out = [];
  for (const s of segs) {
    const last = out[out.length - 1];
    if (s.kind === "lit" && last && last.kind === "lit") last.value += s.value;
    else out.push(s);
  }
  return out;
}

function buildGateInput(segments, counterStr) {
  if (segments.length === 2) {
    if (segments[0].kind === "lit" && segments[1].kind === "yak") return segments[0].value + counterStr;
    if (segments[0].kind === "yak" && segments[1].kind === "lit") return counterStr + segments[1].value;
  }
  if (segments.length === 3 && segments[0].kind === "lit" && segments[1].kind === "yak" && segments[2].kind === "lit") {
    return segments[0].value + counterStr + segments[2].value;
  }
  return segments.map(s => (s.kind === "yak" ? counterStr : s.value)).join("");
}

// PoW çözümü: sha256(input) -> words[wordIdx] -> (>>>shift | &mask) === target
function solveGatePow(html, gate) {
  if (!gate || !gate.n) return "";
  const n = String(gate.n);
  const bits = Number(gate.b) || 12;
  const limit = Math.min(Math.max(1000000, 1 << Math.min(bits + 8, 22)), 4000000);
  const parsed = parseGateFunction(html, n, bits);
  if (parsed) {
    const { segments, radix, wordIdx, shift, mask, target } = parsed;
    for (let i = 0; i < limit; i++) {
      const c = i.toString(radix);
      let w = sha256Words(buildGateInput(segments, c))[wordIdx] | 0;
      if (shift !== null) w = w >>> shift;
      if (mask !== null) w = w & mask;
      if (w === target || w >>> 0 === target) return c;
    }
    return "";
  }
  // Klasik fallback: sha256("n:i")[0] >>> (32-bits) === 0
  const prefix = n + ":";
  const zeros = 32 - bits;
  for (let i = 0; i < limit; i++) {
    if (!(sha256Words(prefix + i)[0] >>> zeros)) return String(i);
  }
  return "";
}

// window.NP_CONFIG = {...} parse + gate PoW çözümü, "&p=" ekini üretir
function parseNpConfig(html) {
  const m = html.match(/window\.NP_CONFIG\s*=\s*(\{[\s\S]*?\});\s*(?:window\.|<\/script>|$)/i)
    || html.match(/window\.NP_CONFIG\s*=\s*(\{[\s\S]*?\});/);
  if (!m || !m[1]) return null;
  try {
    const cfg = JSON.parse(m[1]);
    if (cfg && cfg.gate && cfg.gate.n) {
      const p = solveGatePow(html, cfg.gate);
      if (p) {
        cfg._gateSuffix = "&p=" + p;
        for (const s of cfg.sources || []) {
          if (s && typeof s.master === "string" && !s.master.includes("&p=")) s.master += cfg._gateSuffix;
        }
        for (const s of cfg.subtitles || []) {
          if (s && typeof s.url === "string" && !s.url.includes("&p=")) s.url += cfg._gateSuffix;
        }
      }
    }
    return cfg;
  } catch { return null; }
}

// iframe sayfasından altyazıları toplar (NP_CONFIG.subtitles + tracks + .vtt regex)
function extractSubtitles(html, refererUrl, npCfg) {
  const subs = [];
  const seen = new Set();
  const base = originOf(refererUrl, PLAYER_ORIGIN);
  const hdrs = { Referer: base + "/", Origin: base, "User-Agent": BOT_UA, Accept: "*/*" };
  const push = (url, lang, label, forced) => {
    url = absolutizeUrl(String(url).replace(/\\\//g, "/").replace(/\\u0026/g, "&"), base);
    if (!url || seen.has(url)) return;
    if (url.includes("nsub.php") && !url.includes("&p=") && npCfg?._gateSuffix) url += npCfg._gateSuffix;
    seen.add(url); seen.add(url.replace(/&p=[^&]+/, ""));
    label = String(label || "").replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).trim();
    const isForced = !!forced || /forced|zorunlu/i.test(label) || url.includes("forced");
    const meta = langMeta(lang, label, isForced);
    subs.push({ id: String(subs.length), url, language: meta.language, name: meta.name, title: meta.name, lang: meta.code, langCode: meta.iso3, label: meta.name, isForced, headers: hdrs });
  };
  for (const s of (npCfg && Array.isArray(npCfg.subtitles) ? npCfg.subtitles : [])) {
    push(s.url || s.file, s.lang, s.label, s.forced);
  }
  const trk = html.match(/openPlayer\s*\([\s\S]*?(\[\s*\{\s*["']file["'][\s\S]*?\])\s*\)/)
    || html.match(/tracks\s*:\s*(\[\s*\{[\s\S]*?\}\s*\])/);
  if (trk) {
    try {
      for (const t of JSON.parse(trk[1]) || []) {
        if (t && (t.file || t.url)) push(t.file || t.url, t.lang, t.label, t.forced);
      }
    } catch {}
  }
  const rxs = [
    /"(?:file|url)"\s*:\s*"([^"]+(?:\.vtt|nsub\.php)[^"]*)"[\s\S]*?"label"\s*:\s*"([^"]+)"/gi,
    /"label"\s*:\s*"([^"]+)"[\s\S]*?"(?:file|url)"\s*:\s*"([^"]+(?:\.vtt|nsub\.php)[^"]*)"/gi,
  ];
  for (const rx of rxs) {
    let mm;
    while ((mm = rx.exec(html))) {
      const a = mm[1], b = mm[2];
      const isFileA = a.includes(".vtt") || a.includes("nsub.php");
      push(isFileA ? a : b, isFileA ? "" : "", isFileA ? b : a, false);
    }
  }
  if (!subs.length) {
    const rx = /https?:\/\/[^\s"'<>]+\.vtt[^\s"'<>]*/gi;
    let mm;
    while ((mm = rx.exec(html))) {
      const u = mm[0].replace(/\\\//g, "/");
      push(u, u.includes("forced") ? "forced" : /\.en\.|en\.vtt|eng/.test(u) ? "en" : "tr", "", u.includes("forced"));
    }
  }
  return sortSubtitles(subs).map((s, i) => ({ ...s, id: String(i) }));
}

// Tek bir iframe.php URL'sini çözümle -> { hlsUrl, subtitles, origin, m3u8Text, hasDublaj, hasAltyazi }
async function resolveIframe(iframeUrl, pageUrl, ms = 2500) {
  try {
    const iframeOrigin = originOf(iframeUrl, PLAYER_ORIGIN);
    const pageOrigin = pageUrl && originOf(pageUrl) !== iframeOrigin ? pageUrl : PROVIDER_DOMAIN + "/";
    const res = await fetchHttp(iframeUrl, {
      headers: { "User-Agent": BOT_UA, Referer: pageOrigin, Origin: originOf(pageOrigin, iframeOrigin) },
      signal: timeoutSignal(ms),
    });
    if (!res.ok) return null;
    const html = await res.text();
    if (html.length < 500 && /domain may be for sale|parked/i.test(html)) return null;

    let hls = null, hasDub = false, hasAlt = false;
    const npCfg = parseNpConfig(html);

    // a) NP_CONFIG.sources[].master
    if (npCfg && Array.isArray(npCfg.sources) && npCfg.sources.length) {
      const srcs = npCfg.sources.filter(s => s && s.master);
      if (srcs.length) {
        hasDub = srcs.some(s => String(s.kind || "").toLowerCase() === "dub" || /dub/i.test(s.title || ""));
        hasAlt = srcs.some(s => String(s.kind || "").toLowerCase() !== "dub" && !/dub/i.test(s.title || ""));
        const pick = srcs.find(s => String(s.kind || "").toLowerCase() === "dub") || srcs[0];
        hls = absolutizeUrl(String(pick.master).replace(/\\\//g, "/").replace(/\\u0026/g, "&"), iframeOrigin);
      }
    }
    // b) openPlayer("id") -> source2.php?v=id -> playlist[0].sources[0].file
    if (!hls) {
      const om = html.match(/openPlayer\s*\(\s*['"]([^'"]+)['"]/);
      if (om) {
        for (const u of [iframeOrigin + "/source2.php?v=" + om[1],
                         iframeOrigin + "/source2.php?v=" + encodeURIComponent(om[1])]) {
          try {
            const r = await fetchHttp(u, {
              headers: { "User-Agent": BOT_UA, Referer: pageOrigin, Origin: iframeOrigin, "X-Requested-With": "XMLHttpRequest" },
              signal: timeoutSignal(ms),
            });
            if (r.ok) {
              const j = await r.json();
              const file = (j?.playlist || [])[0]?.sources?.[0]?.file || (typeof j?.data === "string" ? j.data : null);
              if (file) {
                hls = absolutizeUrl(file.replace("/m.php", "/master.m3u8").replace("m.php", "master.m3u8"), iframeOrigin);
                break;
              }
            }
          } catch {}
        }
      }
    }
    // c) file: av("...") + k:"..."
    if (!hls) { const av = decodeAvFile(html); if (av) hls = absolutizeUrl(av, iframeOrigin); }
    // d) regex .m3u8
    if (!hls) {
      const patterns = [
        /"master"\s*:\s*"(https?:\/\/[^"]+\/nm\.php[^"]*)"/,
        /file\s*:\s*"(https?:\/\/[^"]+\.m3u8[^"]*)"/,
        /src\s*:\s*"(https?:\/\/[^"]+\.m3u8[^"]*)"/,
        /"(https?:\/\/[^"]*\/master\.m3u8[^"]*)"/,
        /"(https?:\/\/[^"]*\.m3u8[^"]*)"/,
      ];
      for (const rx of patterns) {
        const m = html.match(rx);
        if (m) {
          hls = absolutizeUrl(m[1].replace(/\\\//g, "/").replace(/\\u0026/g, "&"), iframeOrigin);
          if (hls.includes("nm.php") && !hls.includes("&p=") && npCfg?._gateSuffix) hls += npCfg._gateSuffix;
          break;
        }
      }
    }
    if (!hls) return null;

    const subtitles = extractSubtitles(html, iframeUrl, npCfg);

    // m3u8 doğrulama + içerik analizi için playlist'i çek
    let m3u8Text = "";
    try {
      const r = await fetchHttp(hls, {
        headers: { Referer: iframeOrigin + "/", Origin: iframeOrigin, "User-Agent": BOT_UA },
        signal: timeoutSignal(2500),
      });
      if (!r.ok) return null;
      const t = await r.text();
      if (!t.includes("#EXTM3U")) return null;
      m3u8Text = t;
    } catch {}

    return {
      hlsUrl: hls,
      subtitles,
      origin: iframeOrigin,
      m3u8Text,
      hasDublaj: hasDub || undefined,
      hasAltyazi: (hasAlt && (hasDub || subtitles.length > 0)) || subtitles.length > 0 || undefined,
    };
  } catch { return null; }
}

// iframe çözümü + mirror fallback (four/sn.dplayer82, four.pichive)
async function resolveIframeWithMirrors(iframeUrl, pageUrl, ms = 3000) {
  if (!iframeUrl || !PLAYER_HOST_RE.test(iframeUrl)) {
    return null;
  }
  const first = await resolveIframe(iframeUrl, pageUrl, ms);
  if (first && first.hlsUrl) return first;
  const vm = iframeUrl.match(/[?&]v=([a-zA-Z0-9]+)/);
  if (vm) {
    const vid = vm[1];
    const hm = iframeUrl.match(/^https?:\/\/([^/?#:]+)/i);
    let sub = "four";
    if (hm && hm[1] && hm[1].split(".").length >= 3) sub = hm[1].split(".")[0];
    // PLAYER_HOSTS x (PLAYER_SUBS + mevcut sub) çapraz mirror denemesi
    let mirrors = [];
    for (const host of PLAYER_HOSTS) {
      for (const s of [...PLAYER_SUBS, sub]) {
        mirrors.push("https://" + s + "." + host + "/iframe.php?v=" + vid);
      }
    }
    mirrors = mirrors.filter((u, i, a) =>
      u !== iframeUrl && !PLAYER_HOSTS.some(h => u.includes("//" + h)) && a.indexOf(u) === i);
    try {
      return await firstSuccess(mirrors.map(u => resolveIframe(u, pageUrl, 2500)));
    } catch {}
  }
  return null;
}

// iframe snippet'inden src çıkarır
function extractIframeSrc(snippet) {
  const m = String(snippet || "").match(/src=["']([^"']+)["']/i);
  if (!m) return null;
  let u = m[1];
  if (u.startsWith("//")) u = "https:" + u;
  return u;
}

// =====================================================================
// [9] DİL / KALİTE META + m3u8 PLAYLIST ANALİZİ
// ---------------------------------------------------------------------
//  #EXT-X-STREAM-INF: RESOLUTION, BANDWIDTH, CODECS, FRAME-RATE, VIDEO-RANGE
//  #EXT-X-MEDIA     : TYPE=AUDIO|SUBTITLES, LANGUAGE, NAME  -> dil setleri
// =====================================================================

const LANG_FLAGS = { tr: "🇹🇷", en: "🇬🇧", ja: "🇯🇵", ko: "🇰🇷", de: "🇩🇪", fr: "🇫🇷", es: "🇪🇸", it: "🇮🇹", ru: "🇷🇺", pt: "🇵🇹", ar: "🇸🇦", az: "🇦🇿", hi: "🇮🇳", zh: "🇨🇳", nl: "🇳🇱", pl: "🇵🇱", uk: "🇺🇦", el: "🇬🇷", sv: "🇸🇪", no: "🇳🇴", da: "🇩🇰", fi: "🇫🇮", cs: "🇨🇿", hu: "🇭🇺", ro: "🇷🇴", bg: "🇧🇬", hr: "🇭🇷", sr: "🇷🇸", th: "🇹🇭", vi: "🇻🇳", id: "🇮🇩", ms: "🇲🇾", fa: "🇮🇷", he: "🇮🇱" };
const LANG_ORDER = ["tr", "en", "ja", "ko", "de", "fr", "es", "it", "ru", "pt", "ar", "az", "hi", "nl", "pl", "uk", "el", "zh"];
const LANG_NAMES = {
  tr: { iso3: "tur", language: "Turkish", name: "Türkçe" },
  en: { iso3: "eng", language: "English", name: "İngilizce" },
  ja: { iso3: "jpn", language: "Japanese", name: "Japonca" },
  ko: { iso3: "kor", language: "Korean", name: "Korece" },
  de: { iso3: "deu", language: "German", name: "Almanca" },
  fr: { iso3: "fra", language: "French", name: "Fransızca" },
  es: { iso3: "spa", language: "Spanish", name: "İspanyolca" },
  it: { iso3: "ita", language: "Italian", name: "İtalyanca" },
  ru: { iso3: "rus", language: "Russian", name: "Rusça" },
  pt: { iso3: "por", language: "Portuguese", name: "Portekizce" },
  ar: { iso3: "ara", language: "Arabic", name: "Arapça" },
  hi: { iso3: "hin", language: "Hindi", name: "Hintçe" },
  zh: { iso3: "zho", language: "Chinese", name: "Çince" },
  nl: { iso3: "nld", language: "Dutch", name: "Felemenkçe" },
  pl: { iso3: "pol", language: "Polish", name: "Lehçe" },
  uk: { iso3: "ukr", language: "Ukrainian", name: "Ukraynaca" },
};

function normTr(s) {
  return (s || "").replace(/İ/g, "i").replace(/I/g, "i").replace(/ı/g, "i")
    .replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ş/g, "s")
    .replace(/ö/g, "o").replace(/ç/g, "c").toLowerCase().trim();
}

// lang kodu + etiket + forced -> { code, iso3, language, name }
function langMeta(lang, label, forced) {
  const l = normTr(lang), b = normTr(label);
  const isForced = !!forced || l.includes("forced") || b.includes("forced") || l.includes("zorunlu") || b.includes("zorunlu");
  const clean = s => s.replace(/\b(forced|zorunlu|narrative|captions|cc|sdh)\b/g, "").replace(/[-_()[\]]/g, " ").trim();
  const lc = clean(l), bc = clean(b);
  // Site kaynaklarında "st"/"sot" (Sotho) yanlışlıkla Türkçe için kullanılıyor
  if (lc === "st" || lc === "sot" || lc.includes("sotho") || bc.includes("sotho") || bc.includes("sesotho")) {
    return { code: "tr", iso3: "tur", language: "Turkish", name: isForced ? "Türkçe (Zorunlu)" : "Türkçe" };
  }
  const two = s => (s || "").split(/[-_\s]/)[0].slice(0, 2);
  const code = LANG_NAMES[lc] ? lc : LANG_NAMES[two(lc)] ? two(lc) : LANG_NAMES[bc] ? bc : LANG_NAMES[two(bc)] ? two(bc) : (lc.length === 2 ? lc : bc.length === 2 ? bc : "und");
  const meta = LANG_NAMES[code];
  if (meta) return { code, iso3: meta.iso3, language: meta.language, name: meta.name + (isForced ? " (Zorunlu)" : "") };
  const rawLabel = String(label || lang || "Altyazı").replace(/\s*\((?:forced|zorunlu)\)/gi, "").replace(/\s*-\s*(?:forced|zorunlu)/gi, "").trim();
  const cap = rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1);
  const iso3 = lc.length === 3 ? lc : bc.length === 3 ? bc : "und";
  return { code: code === "und" ? "und" : code, iso3, language: cap || "Altyazı", name: (cap || "Altyazı") + (isForced ? " (Zorunlu)" : "") };
}

function isTurkishSub(s) {
  const l = (s.lang || s.code || "").toLowerCase();
  const c = (s.langCode || s.iso3 || "").toLowerCase();
  const n = (s.name || s.label || s.title || "").toLowerCase();
  return l === "tr" || l === "st" || c === "tur" || c === "sot" || n.includes("türk") || n.includes("turk") || n.includes("sotho");
}

// Türkçe önce, sonra İngilizce, sonra alfabetik; forced kendi dil grubunda sonra
function sortSubtitles(list) {
  return [...list].sort((a, b) => {
    const af = /forced|zorunlu/i.test(a.label || a.name || "");
    const bf = /forced|zorunlu/i.test(b.label || b.name || "");
    const at = isTurkishSub(a), bt = isTurkishSub(b);
    if (at && bt) return af === bf ? 0 : af ? 1 : -1;
    if (at !== bt) return at ? -1 : 1;
    const ae = a.lang === "en" || a.langCode === "eng" || /ing/i.test(a.label || a.name || "");
    const be2 = b.lang === "en" || b.langCode === "eng" || /ing/i.test(b.label || b.name || "");
    if (ae !== be2) return ae ? -1 : 1;
    const al = a.label || a.name || "", bl = b.label || b.name || "";
    try { return al.localeCompare(bl, "tr"); } catch { return al < bl ? -1 : al > bl ? 1 : 0; }
  });
}

// ["tr","en",...] -> "🇹🇷 / 🇬🇧 +N"
function flagsText(langs, totalHint, max = 3) {
  const set = new Set(); let und = 0;
  for (const l of langs || []) {
    if (!l) continue;
    const c = l.split("-")[0].toLowerCase().trim();
    if (!c || c === "und" || c === "unknown") und++;
    else set.add(c);
  }
  const arr = [...set].sort((a, b) => {
    const ia = LANG_ORDER.indexOf(a), ib = LANG_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });
  const flags = [];
  for (const c of arr) { if (flags.length >= max) break; if (LANG_FLAGS[c]) flags.push(LANG_FLAGS[c]); }
  const extra = Math.max(arr.length + und, totalHint && !arr.length ? totalHint : 0) - flags.length;
  if (flags.length) return flags.join(" / ") + (extra > 0 ? " +" + extra : "");
  return "";
}

function normalizeQuality(q) {
  let s = String(q || "").trim();
  if (!s) return "1080p";
  s = s.split("\n")[0].split("•")[0].trim();
  const u = s.toUpperCase();
  if (u.startsWith("4K") || u.includes("2160") || /^(UHD|ULTRA ?HD)$/.test(u)) return "4K";
  if (u.startsWith("2K") || u.includes("1440") || u === "QHD") return "2K";
  if (u.includes("1080") || /^(FHD|FULL ?HD)$/.test(u)) return "1080p";
  if (u.includes("720") || u === "HD") return "720p";
  if (u.includes("480") || u === "SD") return "480p";
  if (u.includes("360")) return "360p";
  if (/^(AUTO|UNKNOWN|B[İI]L[İI]NM[İI]YOR)$/.test(u)) return "1080p";
  if (/^\d{3,4}$/.test(s)) return s + "p";
  return s;
}

// m3u8 master playlist veya URL'den teknik bilgi çıkarımı
function inspectM3u8(m3u8Text, m3u8Url) {
  const r = {
    embeddedSubtitles: [], audioLangs: [], audioTrackCount: 0,
    hasTurkishAudio: false, hasOriginalAudio: false, isDual: false,
    detectedQuality: null, detectedSource: null, detectedCodec: null,
    detectedBitDepth: null, detectedAudio: null, detectedBitrate: null,
    detectedHdr: null, detectedFps: null, detectedSize: null,
  };
  const text = m3u8Text || "";
  // --- master playlist parse ---
  if (text.includes("#EXTM3U")) {
    let bestRes = 0, bestBw = 0, codecs = "", fps = null, vrange = null;
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith("#EXT-X-STREAM-INF:")) {
        const attr = line.slice(17);
        const res = attr.match(/RESOLUTION=\d+x(\d+)/);
        const bw = attr.match(/(?:AVERAGE-)?BANDWIDTH=(\d+)/);
        const cd = attr.match(/CODECS="([^"]+)"/);
        const fr = attr.match(/FRAME-RATE=([\d.]+)/);
        const vr = attr.match(/VIDEO-RANGE=([A-Z0-9]+)/i);
        const b = bw ? parseInt(bw[1], 10) : 0;
        const h = res ? parseInt(res[1], 10) : 0;
        if (h > bestRes || (h === bestRes && b > bestBw)) {
          bestRes = h; bestBw = b;
          codecs = cd ? cd[1] : codecs;
          fps = fr ? parseFloat(fr[1]) : fps;
          vrange = vr ? vr[1].toUpperCase() : vrange;
        }
      } else if (line.startsWith("#EXT-X-MEDIA:")) {
        const attr = line.slice(13);
        const type = attr.match(/TYPE=([A-Z]+)/)?.[1];
        const lang = (attr.match(/LANGUAGE="([^"]*)"/) || [])[1];
        const name = (attr.match(/NAME="([^"]*)"/) || [])[1] || "";
        if (type === "AUDIO") {
          r.audioTrackCount++;
          const c = (lang || "").split("-")[0].toLowerCase();
          if (c) r.audioLangs.push(c);
          if (c === "tr" || /t[üu]rk/i.test(name)) r.hasTurkishAudio = true;
          else r.hasOriginalAudio = true;
        } else if (type === "SUBTITLES") {
          const meta = langMeta(lang, name, /FORCED=YES/i.test(attr));
          const uri = (attr.match(/URI="([^"]+)"/) || [])[1];
          r.embeddedSubtitles.push({
            id: String(r.embeddedSubtitles.length), url: uri ? absolutizeUrl(uri, originOf(m3u8Url)) : "",
            language: meta.language, name: meta.name, label: meta.name, lang: meta.code, langCode: meta.iso3,
          });
        }
      }
    }
    if (bestRes) r.detectedQuality = bestRes + "p";
    if (bestBw) r.detectedBitrate = (bestBw / 1e6).toFixed(1) + " Mbps";
    if (codecs) {
      if (/dvhe|dvh1|hvc1\.2\.4\.L/i.test(codecs)) r.detectedCodec = "Dolby Vision";
      else if (/hev1|hvc1|dvh/i.test(codecs)) r.detectedCodec = "HEVC";
      else if (/avc1|avc3/i.test(codecs)) r.detectedCodec = "H.264";
      else if (/vp09|vp9/i.test(codecs)) r.detectedCodec = "VP9";
      else if (/av01/i.test(codecs)) r.detectedCodec = "AV1";
      const ac = codecs.toLowerCase();
      if (ac.includes("ec-3") || ac.includes("eac3")) r.detectedAudio = "DD+";
      else if (ac.includes("ac-3") || ac.includes("ac3")) r.detectedAudio = "DD";
      else if (ac.includes("mp4a")) r.detectedAudio = "AAC 2.0";
      else if (ac.includes("dts")) r.detectedAudio = "DTS";
      if (/\.L1[0-9]/.test(codecs) || /hi10p|yuv420p10/i.test(codecs)) r.detectedBitDepth = "10-bit";
    }
    if (vrange && vrange !== "SDR") r.detectedHdr = vrange === "PQ" || vrange === "HLG" ? "HDR" : vrange;
    if (fps) r.detectedFps = Math.round(fps) + " fps";
    r.isDual = r.hasTurkishAudio && r.hasOriginalAudio;
  }
  // --- URL ipuçları ---
  const u = m3u8Url || "";
  if (!r.detectedQuality) {
    const q = u.match(/(2160|1440|1080|720|480|360)p/i);
    if (q) r.detectedQuality = q[1] + "p";
  }
  if (/remux/i.test(u)) r.detectedSource = "BluRay REMUX";
  else if (/bluray|bdrip|brrip/i.test(u)) r.detectedSource = "BluRay";
  else if (/web-?dl|webdl/i.test(u)) r.detectedSource = "WEB-DL";
  else if (/webrip/i.test(u)) r.detectedSource = "WEBRip";
  else if (/hdtv/i.test(u)) r.detectedSource = "HDTV";
  const sz = u.match(/(\d+(?:\.\d+)?)\s*GB/i);
  if (sz) r.detectedSize = sz[1] + " GB";
  return r;
}

// siteHint + inspection -> "Dublaj / Altyazılı" vb. dil başlığı
function languageTitle({ hasTurkishAudio, hasOriginalAudio, isDual, hasTurkishSubtitles, isYerli }) {
  if (isYerli) return "Yerli";
  if (isDual || (hasTurkishAudio && (hasTurkishSubtitles || hasOriginalAudio))) return "Dublaj / Altyazılı";
  if (hasTurkishAudio) return "Dublaj";
  if (hasTurkishSubtitles) return "Altyazılı";
  return "Orijinal";
}

// RelatedResults'tan iframe listesi çıkarır
//  dizi:  getEpisodeSources / getSerieEpisodeSources -> [{source_name, language_name, source_content}]
//  film:  getMoviePartsById -> part.id -> getMoviePartSourcesById_{id}
function collectIframes(related, isTv, providerName) {
  const out = [];
  const toUrl = (v) => {
    if (!v) return null;
    const src = extractIframeSrc(v);
    if (src) return src;
    if (v.startsWith("http://") || v.startsWith("https://")) return v;
    if (v.startsWith("//")) return "https:" + v;
    return null;
  };
  if (isTv) {
    for (const key of ["getEpisodeSources", "getSerieEpisodeSources"]) {
      const arr = related[key]?.result;
      if (out.length) break;
      if (Array.isArray(arr)) {
        for (const s of arr) {
          const u = toUrl(s.source_content || s.source_url || "");
          if (u) out.push({ name: s.source_name || providerName, lang: s.language_name || "Türkçe", iframe: u });
        }
      }
    }
  } else {
    const parts = related.getMoviePartsById?.result;
    if (Array.isArray(parts)) {
      for (const p of parts) {
        const srcs = related["getMoviePartSourcesById_" + p.id]?.result;
        if (Array.isArray(srcs)) {
          for (const s of srcs) {
            const u = toUrl(s.source_content || s.source_url || "");
            if (u) out.push({ name: s.source_name || providerName, lang: p.language_name || s.language_name || "Türkçe", iframe: u });
          }
        }
      }
    }
    for (const [k, v] of Object.entries(related)) {
      if (/PartSources|MovieSources|sources/.test(k)) {
        const arr = v?.result;
        if (Array.isArray(arr)) {
          for (const s of arr) {
            const u = toUrl(s.source_content || s.source_url || "");
            if (u) out.push({ name: s.source_name || providerName, lang: s.language_name || "Türkçe", iframe: u });
          }
        }
      }
    }
  }
  const seen = new Set();
  return out.filter(s => !seen.has(s.iframe) && seen.add(s.iframe));
}

// Son stream nesnesi: {name,title,description,url,quality,format,headers,subtitles}
function buildStreamResult(input) {
  const urlInfo = input.url ? inspectM3u8(undefined, input.url) : {};
  const quality = normalizeQuality(input.inspection?.detectedQuality || input.quality || urlInfo.detectedQuality || "1080p");
  const mainSubs = input.subtitles || input.inspection?.subtitles;
  const allSubs = input.inspection?.allSubtitles || mainSubs || urlInfo.embeddedSubtitles || [];
  const hasTrSub = !!input.inspection?.hasTurkishSubtitles || allSubs.some(isTurkishSub);
  const langT = (input.languageTitle || input.inspection?.languageTitle || "").toLowerCase().trim();
  const originalOnly = !input.inspection && ["orijinal", "original", "yabancı"].includes(langT);
  const hasDub = !originalOnly && (langT.includes("dub") || langT.includes("ses") || langT.includes("dual") || !!urlInfo.hasTurkishAudio || !!input.inspection?.hasTurkishAudio);
  const isDual = !originalOnly && (langT.includes("dual") || (langT.includes("dub") && (langT.includes("alt") || langT.includes("sub"))) || (hasDub && (hasTrSub || !!input.inspection?.hasOriginalAudio || !!urlInfo.hasOriginalAudio)));
  let langLabel = "Orijinal";
  if (langT.includes("yerli") || input.inspection?.isYerli) langLabel = "Yerli";
  else if (isDual) langLabel = "Dublaj / Altyazılı";
  else if (hasDub) langLabel = "Dublaj";
  else if (hasTrSub || langT.includes("alt") || langT.includes("sub")) langLabel = "Altyazılı";
  else if (/orijinal|yabancı|original/.test(langT)) langLabel = "Orijinal";

  const audioLangs = [...(input.audioLangs || []), ...(input.inspection?.audioLangs || []), ...(originalOnly ? [] : urlInfo.audioLangs || [])];
  if (["Yerli", "Dublaj"].includes(langLabel) || hasDub) {
    if (!audioLangs.includes("tr")) audioLangs.unshift("tr");
  }
  if (isDual && (input.inspection?.hasOriginalAudio || urlInfo.hasOriginalAudio) && !audioLangs.some(l => l && l !== "tr")) {
    audioLangs.push("en");
  }
  // bilinen provider -> varsayılan orijinal dil ipucu
  const nm = (input.name || "").toLowerCase();
  const anime = ["fujitora", "lili", "beckman", "vivi", "lucci", "law", "kuma"].some(x => nm.includes(x));
  if (!hasDub && audioLangs.length === 0 && anime) audioLangs.push("ja");
  else if (!hasDub && audioLangs.length === 0 && nm.includes("mihawk")) audioLangs.push("ko");

  const subLangs = allSubs.map(s => (s.lang || s.code || "").toLowerCase().trim() || langMeta(undefined, s.label || s.name).code || "und");
  if ((hasTrSub || langLabel === "Altyazılı") && !subLangs.includes("tr")) subLangs.unshift("tr");
  const audioText = flagsText(audioLangs, input.audioTrackCount || input.inspection?.audioTrackCount || urlInfo.audioTrackCount, 3) || "Orijinal";
  const subText = flagsText(subLangs, undefined, 3);
  const line1 = subText ? "Ses: " + audioText + "  •  Altyazı: " + subText : "Ses: " + audioText;

  const isM3u8 = input.format === "m3u8" || /\.m3u8|\/master\.|\/hls\/|\/txt\//.test(input.url);
  const format = input.format || (isM3u8 ? "m3u8" : /\.mkv(?:[?#]|$)/i.test(input.url) ? "mkv" : /\.mp4(?:[?#]|$)/i.test(input.url) ? "mp4" : "m3u8");
  const parts = [quality];
  for (const v of [
    input.source || input.inspection?.detectedSource || urlInfo.detectedSource,
    input.codec || input.inspection?.detectedCodec || urlInfo.detectedCodec,
    input.bitDepth || input.inspection?.detectedBitDepth || urlInfo.detectedBitDepth,
    (input.codec || input.inspection?.detectedCodec || urlInfo.detectedCodec) === "Dolby Vision" ? null : (input.hdr || input.inspection?.detectedHdr || urlInfo.detectedHdr),
    input.size || input.inspection?.detectedSize || urlInfo.detectedSize,
    input.bitrate || input.inspection?.detectedBitrate || urlInfo.detectedBitrate,
    input.audio || input.inspection?.detectedAudio || urlInfo.detectedAudio,
    input.fps || input.inspection?.detectedFps || urlInfo.detectedFps,
  ]) { if (v) parts.push(v); }
  if (format === "mkv" || format === "mp4") {
    const f = format.toUpperCase();
    if (!parts.some(p => p.toUpperCase() === f)) parts.push(f);
  }
  let line2 = parts.join(" • ");
  if (input.details) line2 = input.details.includes(quality) ? input.details : quality + " • " + input.details;
  const description = [line1, line2].filter(Boolean).join("\n");
  const name = (input.name || "Nuvio").replace(/\s*[[(](?:4K|2K|2160p|1440p|1080p|720p|480p)[\])]/gi, "").trim() || "Nuvio";
  const out = { name, title: name, description, url: input.url, quality: description, format };
  const size = input.size || input.inspection?.detectedSize || urlInfo.detectedSize;
  if (size) out.size = size;
  if (input.headers && Object.keys(input.headers).length) out.headers = input.headers;
  if (mainSubs && mainSubs.length) out.subtitles = mainSubs;
  return out;
}

// =====================================================================
// [10] ANA AKIŞ — getStreams("550","movie") örneği
// =====================================================================

async function rogerGetStreams(rawId, rawType, rawSeason, rawEpisode) {
  const { tmdbId, mediaType, isTv, season, episode, startTime } = parseRequest(rawId, rawType, rawSeason, rawEpisode);
  const ua = BOT_UA;
  log(PROVIDER_NAME, "Tarama Başlatıldı -> TMDB: " + tmdbId + ", Tür: " + mediaType + ", Sezon: " + season + ", Bölüm: " + episode);
  try {
    if (!tmdbId) return [];

    // ADIM 1: TMDB -> IMDb + provider domain paralel
    log(PROVIDER_NAME, "[Adım 1/4] IMDb ID çözümleniyor (" + tmdbId + ")...");
    const [imdbId, base] = await Promise.all([
      tmdbId.startsWith("tt") ? Promise.resolve(tmdbId.split(":")[0]) : resolveImdbId(tmdbId, mediaType),
      getProviderDomain(PROVIDER_ID),
    ]);
    if (!imdbId) { log(PROVIDER_NAME, "IMDb ID bulunamadı.", "warn"); return []; }
    if (!base) { log(PROVIDER_NAME, "Sağlayıcı adresi alınamadı.", "warn"); return []; }

    // ADIM 2: Sitede imdbId ile ara -> { slug, title }
    log(PROVIDER_NAME, "[Adım 2/4] Kaynakta kesin IMDb araması yapılıyor (" + imdbId + ")...");
    const preferMj = PROVIDER_ID === "oden" || PROVIDER_ID === "kuma" || base.includes("yabancidizi") || base.includes("diziwatch");
    const found = await searchContentOnSite(base, imdbId, isTv, ua, preferMj);
    if (!found || !found.slug) { log(PROVIDER_NAME, "Kaynakta " + imdbId + " ile eşleşen içerik bulunamadı.", "warn"); return []; }
    log(PROVIDER_NAME, 'İçerik bulundu: "' + found.title + '"', "success");

    // ADIM 3: Film/bölüm sayfası -> secureData -> iframe listesi
    log(PROVIDER_NAME, "[Adım 3/4] İçerik detayları alınıyor (" + (isTv ? "S" + season + "E" + episode : "Film") + ")...");
    const page = isTv ? await fetchSeriesPage(base, found.slug, season, episode, ua)
                      : await fetchMoviePage(base, found.slug, ua);
    if (!page || !page.secureData) { log(PROVIDER_NAME, "Bölüm sayfası veya secureData bloğu bulunamadı.", "warn"); return []; }
    const decoded = decodeSecureData(page.secureData);
    if (!decoded) { log(PROVIDER_NAME, "secureData deşifre edilemedi.", "warn"); return []; }
    const related = decoded.RelatedResults || decoded.content?.result?.RelatedResults || {};
    const iframes = collectIframes(related, isTv, PROVIDER_NAME);
    if (!iframes.length) { log(PROVIDER_NAME, "Oynatıcı kaynağı bulunamadı.", "warn"); return []; }

    // four/sn mirror'ları öncelikli dene
    const anyDub = iframes.some(s => /dub/i.test(s.lang || "") || /dub/i.test(s.name || ""));
    const anyAlt = iframes.some(s => /alt/i.test(s.lang || "") || /alt/i.test(s.name || ""));
    iframes.sort((a, b) => {
      const rank = u => PLAYER_PREF_RE.test(u) ? 0 : PLAYER_HOST_RE.test(u) ? 1 : 2;
      return rank(a.iframe) - rank(b.iframe);
    });

    // ADIM 4: iframe -> m3u8
    for (const src of iframes) {
      if (!PLAYER_HOST_RE.test(src.iframe)) continue;
      log(PROVIDER_NAME, "Oynatıcı kaynağı çözümleniyor...");
      const resolved = await resolveIframeWithMirrors(src.iframe, page.url);
      if (resolved && resolved.hlsUrl) {
        const isDub = anyDub || !!resolved.hasDublaj || /dub/i.test(src.lang);
        const isAlt = anyAlt || !!resolved.hasAltyazi || resolved.subtitles.length > 0 || /alt/i.test(src.lang);
        const m3u8Info = inspectM3u8(resolved.m3u8Text, resolved.hlsUrl);
        const inspection = {
          ...m3u8Info,
          hasTurkishAudio: m3u8Info.hasTurkishAudio || isDub,
          hasSubtitles: resolved.subtitles.length > 0 || isAlt,
          hasTurkishSubtitles: resolved.subtitles.some(isTurkishSub) || isAlt,
          subtitles: sortSubtitles(resolved.subtitles),
          allSubtitles: sortSubtitles([...resolved.subtitles, ...m3u8Info.embeddedSubtitles]),
        };
        inspection.languageTitle = languageTitle({
          hasTurkishAudio: inspection.hasTurkishAudio,
          hasOriginalAudio: inspection.hasOriginalAudio,
          isDual: inspection.isDual || (inspection.hasTurkishAudio && (inspection.hasTurkishSubtitles || inspection.hasOriginalAudio)),
          hasTurkishSubtitles: inspection.hasTurkishSubtitles,
        });
        const stream = buildStreamResult({
          name: PROVIDER_NAME,
          url: resolved.hlsUrl,
          inspection,
          quality: "1080p",
          format: "m3u8",
          headers: { Referer: resolved.origin + "/", Origin: resolved.origin, "User-Agent": ua },
        });
        const secs = ((Date.now() - startTime) / 1000).toFixed(2);
        log(PROVIDER_NAME, "[Adım 4/4] TAMAMLANDI: 1 adet akış hazırlandı (" + secs + "s)", "success",
          [{ server: stream.name, kalite: stream.quality, title: stream.title }]);
        return [stream];
      }
    }
    log(PROVIDER_NAME, "Video akışı çözümlenemedi.", "warn");
    return [];
  } catch (e) {
    log(PROVIDER_NAME, "Kritik Hata: " + (e?.message || e), "error");
    return [];
  }
}


// =====================================================================
// [12] EXPORT — Nuvio wrapper
//   getStreams -> rogerGetStreams
// =====================================================================

function wrapGetStreams(providerId, coreFn) {
  const pid = String(providerId || "").trim().toLowerCase();
  return async function getStreams(id, type, season, episode) {
    if (pid !== "turkdizi" && isVirtualId(id)) return [];
    const streams = await Promise.resolve().then(() => coreFn(id, type, season, episode));
    return Array.isArray(streams) ? streams : [];
  };
}

const getStreams = wrapGetStreams(PROVIDER_ID, rogerGetStreams);

// Nuvio'nun beklediği yüzey: global + module.exports

  return rogerGetStreams;
})();

// ##################### BACKEND: hancock #####################
const __backend_hancock = (() => {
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
      name: n, title: n, description: "Ses: 🇬🇧\n" + desc,
      url: p.url, quality: "Ses: 🇬🇧\n" + desc,
      format: p.format, headers: p.headers, subtitles: subs,
    };
  });
  log(PROVIDER_NAME, "TAMAMLANDI: " + out.length + " akış hazırlandı.");
  return out;
}


  return hancockGetStreams;
})();

// ##################### BACKEND: marco #####################
const __backend_marco = (() => {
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


  return marcoGetStreams;
})();

// ##################### BACKEND: urouge #####################
const __backend_urouge = (() => {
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


  return urougeGetStreams;
})();

// ##################### BACKEND: newgate #####################
const __backend_newgate = (() => {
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

  return newgateGetStreams;
})();

// =====================================================================
// ORCHESTRATOR — hepsini paralel koştur, backend sırasıyla merge et
// =====================================================================
const LAMA_NAME = "Lama TV";
const LAMA_BACKENDS = [
  ["roger", __backend_roger],
  ["hancock", __backend_hancock],
  ["marco", __backend_marco],
  ["urouge", __backend_urouge],
  ["newgate", __backend_newgate],
];

async function lamaGetStreams(id, type, season, episode) {
  console.log("[" + LAMA_NAME + "] Tarama Başlatıldı -> TMDB: " + id +
    ", Tür: " + type + (type === "tv" ? ", S" + season + "B" + episode : ""));
  const settled = await Promise.allSettled(
    LAMA_BACKENDS.map(([, fn]) => Promise.resolve().then(() => fn(id, type, season, episode)))
  );
  const seen = new Set();
  const out = [];
  settled.forEach((r, i) => {
    const bid = LAMA_BACKENDS[i][0];
    if (r.status !== "fulfilled" || !Array.isArray(r.value)) {
      console.warn("[" + LAMA_NAME + "] " + bid + " hata verdi: " + (r.reason && r.reason.message || r.status));
      return;
    }
    let n = 0;
    for (const s of r.value) {
      const u = String(s && s.url || "").trim();
      if (!u || seen.has(u)) continue;
      seen.add(u);
      out.push(s);
      n++;
    }
    if (n === 0) console.warn("[" + LAMA_NAME + "] " + bid + " boş döndü -> alternatife geçiliyor.");
  });
  console.log("[" + LAMA_NAME + "] TAMAMLANDI: " + out.length + " akış (" +
    LAMA_BACKENDS.map(([b], i) => b + "=" + (settled[i].status === "fulfilled" && Array.isArray(settled[i].value) ? settled[i].value.length : 0)).join(", ") + ")");
  return out;
}

if (typeof globalThis !== "undefined") globalThis.getStreams = lamaGetStreams;
if (typeof global !== "undefined") global.getStreams = lamaGetStreams;
if (typeof window !== "undefined") window.getStreams = lamaGetStreams;
if (typeof module !== "undefined" && module.exports) module.exports.getStreams = lamaGetStreams;
