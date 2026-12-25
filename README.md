# roger-temiz — self-contained roketdizi.life scraper'ı (Nuvio)

izlelan modülündeki obfuscate `providers/roger.js`'in deobfuscate edilmiş,
okunabilir ve **izlelan altyapısına bağımlı olmayan** sürümüdür.
Kaynak site: `PROVIDER_DOMAIN` sabiti (şu an `roketdizi.life`).

## İçerik

```
manifest.json        → Nuvio modül manifestosu
providers/roger.js   → bağımsız provider (getStreams export eder)
```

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

1. `PROVIDER_DOMAIN` → site adresi
2. TMDB `external_ids` → imdb id
3. `POST {site}/api/mj` (`searchContent`) → `used_slug`
4. İçerik sayfası HTML → `enc:{ciphertext,iv,salt}` + `k` parolası
5. `key = PBKDF2-HMAC-SHA512(k, hexSalt, 999, 32B)` → AES-256-CBC → iframe URL
6. `iframe.php` → `window.NP_CONFIG` (sources[].master, subtitles, gate)
7. `NP_GATE` PoW: `sha256(n + salt + i + salt)` koşulu → `&p=<i>` eklenir
8. `nm.php?...&p=...` → m3u8 master playlist → kalite/ses/altyazı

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
