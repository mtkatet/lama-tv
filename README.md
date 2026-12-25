# lama-tv — self-contained film/dizi scraper paketi (Nuvio)

izlelan modülündeki obfuscate provider'ların deobfuscate edilmiş, okunabilir
ve **izlelan altyapısına bağımlı olmayan** sürümleridir.
Kaynak siteler her provider'ın kendi `*_DOMAIN` sabitindedir.

## İçerik

```
manifest.json          → Nuvio modül manifestosu (6 scraper)
providers/lama.js      → ANA SCRAPER: 5 backend'i paralel koşturur, birleştirir (izlelan mantığı)
providers/roger.js     → roketdizi.life  (Türkçe dublaj/altyazı, HLS)
providers/newgate.js   → st.111477.xyz   (MKV/MP4 direct link aggregator)
providers/urouge.js    → lmscript.xyz    (HLS, kalite seçimi)
providers/hancock.js   → movenerds.space (HLS + çok dilli altyazı)
providers/marco.js     → bikiniflix.xyz  (HLS + captions)
```

Hepsi `getStreams(tmdbId, mediaType, season, episode)` export eder ve
QuickJS/Nuvio ortamında çalışır (Node `crypto`/`child_process` gerektirmez).

## Lama TV (aggregate) — izlelan ile birebir çalışma şekli

`lama.js` tek scraper olarak davranır ama içinde 5 backend'i **paralel**
çalıştırır ve sonuçları tek listede döndürür:

- Sıra: Roger → Hancock → Marco → Urouge → Newgate
- Bir backend boş dönerse veya hata verirse diğerleri yine listeye girer
  ("çalışmazsa diğer alternatif" — akış listesinde sıradaki kaynak seçilir)
- Aynı URL'ler dedupe edilir; her stream hangi backend'den geldiğini
  adında taşır (örn. `Hancock [1]`)

Manifest'te `lama` enabled, 5 tekli scraper `enabled:false` (yedek/opsiyonel).
İstersen uygulama ayarlarından tekli provider'ları ayrıca açabilirsin —
ama lama ile birlikte açmak aynı stream'i iki kez listeler.

## Kaldırılan izlelan bağımlılıkları

| Eski (izlelan) | Yeni |
|---|---|
| `cdn.izlelan.com/domains.json` (domain çözümü) | `PROVIDER_DOMAIN` sabiti + opsiyonel `CUSTOM_DOMAINS_URL` |
| `cdn.izlelan.com/availability/*` (index) | kaldırıldı |
| `cdn.izlelan.com/altyazi/*` (AI altyazı) | kaldırıldı |
| `poster.izlelan.com/api/report` (telemetri) | kaldırıldı |

Dosya artık **tek bir domain sabitiyle** çalışır; izlelan kapansa bile etkilenmez.

## Ayarlaman gereken tek yer

`providers/roger.js` içinde:

```js
const PROVIDER_DOMAIN  = "https://roketdizi.life";  // site taşınırsa güncelle
const FALLBACK_DOMAINS = [];                        // yedek adresler (opsiyonel)
const CUSTOM_DOMAINS_URL = "";                      // kendi domains.json URL'in (opsiyonel)

const TMDB_KEYS = [
  // "SENIN_TMDB_KEYIN_BURAYA",   <- kendi key'ini ekle (themoviedb.org -> Settings -> API, ücretsiz)
  ...yede key'ler...
];
```

CUSTOM_DOMAINS_URL formatı (izlelan ile aynı):
`{"roger": "https://yeni-domain.com"}` veya `{"data":{"domains":{"roger":"https://..."}}}`

## Nasıl çalışır (özet)

**roger** (roketdizi.life):
1. `PROVIDER_DOMAIN` → site adresi
2. TMDB `external_ids` → imdb id
3. `POST {site}/api/mj` (`searchContent`) → `used_slug`
4. İçerik sayfası HTML → `enc:{ciphertext,iv,salt}` + `k` parolası
5. `key = PBKDF2-HMAC-SHA512(k, hexSalt, 999, 32B)` → AES-256-CBC → iframe URL
6. `iframe.php` → `window.NP_CONFIG` (sources[].master, subtitles, gate)
7. `NP_GATE` PoW: `sha256(n + salt + i + salt)` koşulu → `&p=<i>` eklenir
8. `nm.php?...&p=...` → m3u8 master playlist → kalite/ses/altyazı

**newgate** (Stremio-format): `GET st.111477.xyz/config/{b64(upstream)}/stream/{movie|series}/{imdb}[:S:E].json` → `streams[].url` (MKV/MP4).

**urouge**: `GET lmscript.xyz/v1/{movies|shows}?filters[q]={imdb}&...&expand=streams` → en yüksek kalite m3u8.

**hancock**: `GET api.movenerds.space/api/stream?tmdbId=&type=&title=...` → adayları probe eder (HLS manifest / Range), host başına 1, max 4 + çok dilli altyazılar.

**marco**: `GET media.bikiniflix.xyz/source1/{movie|tv}/{tmdb}[/{s}/{e}]?title=&year=&imdb=` → HLS manifest doğrulanır + captions → altyazılar.

## Yerel test

```sh
node run2.js roger.temiz 550 movie     # Fight Club
node run2.js roger.temiz 1396 tv 1 1   # Breaking Bad S1E1
```

## Nuvio'da kullanım

Klasörü public host et (GitHub repo yeterli), Nuvio'ya manifest raw URL'sini ver:

```
https://raw.githubusercontent.com/<kullanici>/<repo>/main/manifest.json
```

Not: içinde `curl` fallback var — sadece Node tarafında TLS engellenince
devreye girer; uygulamada `child_process` yoksa otomatik native fetch kullanılır.
