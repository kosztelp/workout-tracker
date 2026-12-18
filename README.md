# Edzéskövető

Egyszerű, offline is működő edzésnapló (PWA) Vue 3-mal és Tailwind CSS-sel. Minden adat a böngésző saját tárhelyén (localStorage) van.

## Funkciók
- Edzések rögzítése dátummal, címkékkel, gyakorlatokkal, sorozatokkal (drop szett / kombó részletekkel)
- **Legutóbbi eredmény** minden gyakorlatnál, egy kattintással átvehető
- **Egyéni csúcsok (PR)** jelölése, élőben szerkesztés közben is
- **Haladás grafikon** gyakorlatonként: becsült 1RM (Epley), max súly, volumen
- **Pihenő stopper** hanggal és rezgéssel (kézzel indítható)
- **Összecsukható gyakorlatok** a szerkesztőben
- **GitHub szinkron**: az adatok egy privát repó JSON-fájljába mentődnek, több eszköz között szinkronban
- **Edzéssablonok** és „megismétlés ma” gomb
- **Keresés és szűrés** gyakorlatra, címkére
- **Saját címkék** (hozzáadás, törlés, sorrend)
- **Világos / sötét / rendszer szerinti téma**
- Mentés (export) és visszatöltés (import) JSON-ba, mentés-emlékeztetővel

## GitHub szinkron beállítása
1. Hozz létre egy **privát** repót az adatoknak (nálam: `data`, minden app egy saját mappába ment), README-vel.
2. Készíts egy *fine-grained* tokent: https://github.com/settings/personal-access-tokens/new
   - Repository access: **Only select repositories** → `data`
   - Repository permissions → **Contents: Read and write** (mást ne)
3. Az appban: Beállítások → GitHub szinkron → töltsd ki (alapból: `kosztelp` / `data` / `workout-tracker/edzesek.json` – csak a tokent kell beírni) → **Szinkron most**.
4. Minden eszközön ugyanígy. Az első szinkron összefésüli az eszközök edzéseit.

A token csak az adott eszköz böngészőjében tárolódik, az exportba és a GitHubos fájlba nem kerül bele.
Ne az app nyilvános repóját használd adattárolásra, mert ott bárki láthatná az edzéseidet.

## Fájlok
| Fájl | Szerep |
|---|---|
| `index.html` | felület (Vue sablon) |
| `app.js` | logika |
| `tailwind.css` | stílus forrása (Tailwind v4) |
| `styles.css` | lefordított stílus – ezt tölti be az oldal |
| `sw.js` | service worker (offline működés) |
| `manifest.json`, `icon.svg`, `icons/` | PWA telepítéshez |

## Stílus újrafordítása
Ha az `index.html`-ben vagy az `app.js`-ben új Tailwind osztályt használsz, fordítsd újra a CSS-t (Node.js kell hozzá):

```bash
npx @tailwindcss/cli -i tailwind.css -o styles.css --minify
```

## Frissítés után
Ha módosítasz valamit, léptesd a `CACHE_NAME` verzióját a `sw.js` elején (pl. `v3` → `v4`), hogy a telepített app biztosan az új fájlokat töltse be.

## Küldés Stravára

Beállítások → Strava → „Küldés Stravára gomb”. Az edzéseknél megjelenik a gomb; csak akkor küld, ha megnyomod.
Az app a `data` repó `workout-tracker/strava-queue.json` fájljába írja a kérést, és a `data` repó
„Strava küldés” GitHub Actionje hozza létre a tevékenységet (Weight Training). A Strava titkos kulcsa
csak a `data` repó Secrets beállításaiban van, az appba nem kerül. Beállítási lépések: az appban a Strava résznél.
