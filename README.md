# Limbi Străine 🇮🇹

Aplicație simplă pentru învățat limbi străine, nivel începător. Merge pe Android ca o aplicație normală (iconiță pe ecran, ecran complet, funcționează și offline).

## Instalare pe Android

1. Deschide în **Chrome** pe telefon adresa aplicației (GitHub Pages, vezi mai jos).
2. Meniul **⋮** → **Instalează aplicația** (sau **Adaugă pe ecranul de pornire**).
3. Gata — apare iconița „Limbi” pe telefon.

Pronunția folosește vocea telefonului. Dacă nu se aude italiana: Setări → Sistem → Limbi → Text-to-speech → Google → instalează datele vocale pentru italiană.

## Ce conține

- **Limbi:** italiană (urmează sârba)
- **Categorii:** Vocabular
  - Culori
  - Numere
- **Moduri de învățare** pentru fiecare lecție:
  - **Listă** – cuvânt, pronunție, traducere, buton 🔊
  - **Cartonașe** – vezi un cuvânt, te gândești, apeși „Arată răspunsul”, apoi spui sincer dacă l-ai știut (cele neștiute revin). Poți alege să vezi întâi italiana sau româna
  - **Test** – fără variante de răspuns: vezi cuvântul în română și îl **scrii sau îl spui** în italiană, sau asculți cuvântul și îl scrii (dictare). Aplicația verifică ce ai scris/spus; recordul se salvează pe telefon
  - **Vorbește** 🎤 – aplicația te ascultă prin microfon și îți spune dacă ai pronunțat corect:
    - *Citește cuvântul* – vezi cuvântul italian și îl spui cu voce tare
    - *Spune-l în italiană* – vezi doar traducerea în română și îți amintești singur cuvântul
    - Merge în Google Chrome, cere voie la microfon prima dată și are nevoie de internet

- **📹 Apel video cu Giulia** – un personaj animat care te sună și vorbește cu tine pe o temă (Să ne cunoaștem, La cafenea, La magazinul de haine, Pe stradă, La piață):
  - 3 niveluri: **Ușor** (vorbește rar, vezi textul + traducerea + variante de răspuns), **Mediu** (viteză normală, mai multe întrebări, traducerea la cerere), **Greu** (fără text, cele mai multe întrebări)
  - Răspunzi cu vocea (🎤) sau scris (⌨️). Poți spune oricând „Puoi ripetere?” sau „Più piano” și repetă mai rar
  - **🇷🇴 Ajutor**: îi spui în română ce vrei să răspunzi, iar ghidul îți arată și îți citește fraza în italiană
  - Dialogurile sunt gata scrise (fără AI), în `data/it-apel.json`: personajul înțelege răspunsurile prevăzute acolo

## Cum adaugi conținut

Tot conținutul stă în folderul `data/`. Nu trebuie modificat codul.

### O lecție nouă (subcategorie)
În `data/it.json`, în `subcategories` din categoria dorită, adaugi:

```json
{
  "id": "familie",
  "name": "Familie",
  "icon": "👨‍👩‍👧",
  "description": "Membrii familiei.",
  "items": [
    { "word": "madre", "ro": "mamă", "pron": "má-dre" }
  ]
}
```

Câmpuri pentru fiecare cuvânt (`items`):

| câmp | obligatoriu | ce e |
|---|---|---|
| `word` | da | cuvântul în limba străină |
| `ro` | da | traducerea în română |
| `pron` | nu | pronunția, scrisă cum se citește în română |
| `note` | nu | observație (ex. forma de feminin) |
| `alt` | nu | alte răspunsuri acceptate la test (ex. `["fra"]` pentru `tra`) |
| `color` | nu | o culoare (`#d32f2f`) afișată lângă cuvânt |
| `symbol` | nu | un simbol scurt afișat lângă cuvânt (ex. `7`) |

### O categorie nouă (ex. Verbe, Pronume, Propoziții)
În `data/it.json`, în `categories`:

```json
{ "id": "verbe", "name": "Verbe", "icon": "🏃", "subcategories": [] }
```

O categorie fără lecții apare ca „în curând”.

### O limbă nouă (ex. sârbă)
1. Copiezi `data/it.json` în `data/sr.json` și traduci cuvintele.
2. Adaugi limba în `data/languages.json`:

```json
{ "code": "sr", "name": "Sârbă", "flag": "🇷🇸", "tts": "sr-RS", "level": "Începători", "file": "data/sr.json" }
```

## Tehnic

Aplicație web (PWA) fără dependențe: `index.html`, `styles.css`, `app.js`, `sw.js` (offline), `manifest.json` (instalare). Publicată prin GitHub Pages.

## 🤖 Conversație liberă cu AI (opțional)

Giulia vorbește liber cu tine, prin Claude (Anthropic). Ai nevoie de o cheie API proprie:
1. Pe **platform.claude.com** → *API keys* → creezi o cheie (și, la *Limits*, o limită lunară, ex. 5 $).
2. În aplicație: Italiană → **Conversație liberă cu AI** → lipești cheia la pasul 1.

- Cheia rămâne **doar pe telefonul tău** (în memoria browserului) și pleacă doar spre `api.anthropic.com`. Nu se pune niciodată în cod: depozitul e public.
- Alegi modelul (Haiku 5.5 e cel mai ieftin), nivelul, subiectul și vocea.
- Fără buton de înregistrare: după ce Giulia termină, aplicația te ascultă singură; când taci, trimite.
- **🇷🇴 Întreb în RO**: următoarea frază o spui în română; Giulia îți arată cum se spune în italiană.
- Costul apelului apare în timp real, sus în dreapta; totalul, în setări.
- Vocea Giuliei și ascultarea le face telefonul. La AI pleacă doar textul. Pe unele telefoane, Chrome trimite sunetul la Google pentru transcriere, dacă nu are pachetul de limbă descărcat local (setările îți arată care e situația).
