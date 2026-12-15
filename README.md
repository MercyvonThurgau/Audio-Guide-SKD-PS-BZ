# Wissenschaftlicher Audio-Guide – Staatliche Kunstsammlungen Dresden (PWA)

**Thema:** *Antike Frauenbilder zwischen Macht, Opfer und Mythos*  
**Sammlungen:** Skulpturensammlung bis 1800 & Gemäldegalerie Alte Meister (Semperbau am Zwinger & Deutscher Pavillon)

Diese Mobile-Web-App (Progressive Web App) arbeitet rein clientseitig ohne Server-Backend und speichert alle Dateien lokal über den Service Worker (`sw.js`), sodass der Rundgang im Museumsgebäude vollständig offline funktioniert.

---

## Dateistruktur

```text
/
├── index.html       # Hauptstruktur (Startseite, Stationen, Modals, Zoom)
├── style.css        # Minimalistisches Museumsdesign (max. 480px Hochformat)
├── app.js           # Routenführung, SVG-Lageplan, Audio-Player & Pin-Sync
├── stations.json    # Alle 6 Stationen, Texte, Quellen, Pin-Koordinaten & Pfade
├── manifest.json    # PWA-Manifest für Homescreen-Installation
├── sw.js            # Service Worker für Offline-Caching (inkl. Audio-Seeking)
├── README.md        # Diese Anleitung
├── images/          # Werkabbildungen, Vergleichsbilder, Exkurs-Bilder & Icons
└── audio/           # MP3-Dateien (Original „Paul & Billy“ & KI-Stimme)
```

> **Sofort testbar ohne Bilder & MP3s:** Solange noch keine eigenen Fotos oder Audiodateien in `/images` und `/audio` liegen, zeigt die App automatisch elegante Museums-Platzhalterkarten mit dem erwarteten Dateinamen an. Im Audio-Player greift automatisch ein **Demo-Takt**, sodass Sie Play/Pause, `-10s`, `1.25x`, den nahtlosen Sprecherwechsel und die **synchronisierten Bild-Pins (0–90 Sek.)** sofort ausprobieren können.

---

## 1. Dateien für den Ordner `/images`

Legen Sie die Werk- und Vergleichsfotos unter genau diesen Namen im Ordner `images/` ab (empfohlen: JPG, ca. 1200–1600 px lange Kante, komprimiert für schnelles Offline-Laden):

### Hauptabbildungen der 6 Stationen
* `images/s01_atalante.jpg` – Station 1: Pierre Lepautre, *Atalante* (1704)
* `images/s02_apollo_daphne.jpg` – Station 2: Nach Bernini, *Apollo und Daphne* (Bronze, Inv.-Nr. H4 153/6)
* `images/s03_paris_helena.jpg` – Station 3: Bronzegruppe *Paris und Helena / Raub der Helena*
* `images/s04_laokoon.jpg` – Station 4: *Laokoon-Gruppe* (Mengs’scher Gipsabguss)
* `images/s05_lucilla_venus.jpg` – Station 5: Porträtstatue der *Lucilla* (Inv.-Nr. Hm 394) / Dialog-Ansicht
* `images/s06_herkulanerinnen.jpg` – Station 6: *Große und zwei Kleine Herkulanerinnen*

### Vergleichsabbildungen (Vertiefung „Vergleich zu ähnlichen Darstellungen“)
* `images/s01_vergleich_hippomenes.jpg` – Guillaume Coustou, *Hippomenes*
* `images/s02_vergleich_bernini_rom.jpg` – Gian Lorenzo Bernini, *Apollo und Daphne* (Rom, Galleria Borghese)
* `images/s03_vergleich_reni_kauffmann.jpg` – Gemälde zum Raub der Helena (Guido Reni / Angelika Kauffmann)
* `images/s04_vergleich_vatikan.jpg` – Vatikanisches Marmororiginal der *Laokoon-Gruppe* (und/oder Trojanisches Pferd)
* `images/s05_vergleich_schlummernde_venus.jpg` – Giorgione/Tizian, *Schlummernde Venus* (Gal.-Nr. 185)
* `images/s06_vergleich_kleine_herkulanerin.jpg` – *Kleine Herkulanerin* / Vergleichsreplik

### Exkurs-Abbildungen (nur Station 6)
* `images/s06_exkurs_diana.jpg` – *Diana von Versailles*
* `images/s06_exkurs_demeter.jpg` – *Demeter*

*(Die App-Icons `images/icon-192.svg` und `images/icon-512.svg` sind bereits vorhanden.)*

---

## 2. Dateien für den Ordner `/audio`

Jede Audio-Spur existiert in **zwei Varianten** für den nahtlosen Umschalter (`Original (Paul & Billy)` vs. `KI-Stimme`). Wichtig: Beide Sprachvarianten einer Station sollten möglichst dieselbe Zeitstruktur haben, damit die Pin-Zeitstempel synchron bleiben.

Für jede Station `XX` (`01` bis `06`):

| Datei (Original: Paul & Billy) | Datei (KI-Stimme) | Verwendung |
| :--- | :--- | :--- |
| `audio/sXX_basis_original.mp3` | `audio/sXX_basis_ki.mp3` | Moderierte 90-Sekunden-Betrachtung (Haupt-Player) |
| `audio/sXX_ref_original.mp3` | `audio/sXX_ref_ki.mp3` | Vertiefung 1: Antikes Referenzwerk |
| `audio/sXX_vergleich_original.mp3` | `audio/sXX_vergleich_ki.mp3` | Vertiefung 2: Vergleich zu ähnlichen Darstellungen |
| `audio/sXX_kuenstler_original.mp3` | `audio/sXX_kuenstler_ki.mp3` | Vertiefung 3: Künstler und Entstehung |
| `audio/sXX_kunstgeschichte_original.mp3` | `audio/sXX_kunstgeschichte_ki.mp3` | Vertiefung 4: Kunstgeschichtliche Infos |

Beispiel für Station 1:
* `audio/s01_basis_original.mp3` und `audio/s01_basis_ki.mp3`
* `audio/s01_ref_original.mp3` und `audio/s01_ref_ki.mp3`
* `audio/s01_vergleich_original.mp3` und `audio/s01_vergleich_ki.mp3`
* `audio/s01_kuenstler_original.mp3` und `audio/s01_kuenstler_ki.mp3`
* `audio/s01_kunstgeschichte_original.mp3` und `audio/s01_kunstgeschichte_ki.mp3`

---

## 3. Pin-Koordinaten, Zeitstempel und Texte anpassen

Alle Inhalte sind zentral in `stations.json` hinterlegt:
* **Pin-Positionen:** `x` (0–100 % von links) und `y` (0–100 % von oben) pro Pin feinjustieren, sobald Ihre endgültigen Werkfotos vorliegen.
* **Synchronisierte Blickführung:** `startSec` und `endSec` (in Sekunden) legen exakt fest, wann das jeweilige Pin während der Basis-Audiospur farbig aufleuchtet und seine Beschriftung am unteren Bildrand einblendet.
* **Cache-Update nach Änderungen:** Wenn Sie später neue Bilder oder MP3s hinzufügen, erhöhen Sie in `sw.js` einfach `CACHE_NAME` (z. B. von `skd-audioguide-v1` auf `skd-audioguide-v2`) oder tippen auf der Startseite auf „Offline-Inhalte aktualisieren“.

---

## 4. Lokal starten (per Doppelklick)

* **Nur am PC testen:** Doppelklick auf **`start_audioguide.bat`** → startet den Server unter `http://127.0.0.1:8000` und öffnet direkt den Browser (Tipp: `F12` für Smartphone-Ansicht).
* **Direkt am Handy im selben WLAN testen:** Doppelklick auf **`start_fuer_handy.bat`** → ermittelt automatisch die WLAN-IP Ihres PCs und zeigt die Adresse (z. B. `http://192.168.x.x:8000`) an, die Sie einfach am Handy im Browser eintippen können.
* Zum Beenden des Servers einfach das Konsolenfenster schließen.

---

## 5. Veröffentlichung über GitHub Pages (inkl. HTTPS & Smartphone-Offline-Nutzung)

Die GitHub-Pages-Anbindung ist bereits über `.github/workflows/deploy-pages.yml` und `.nojekyll` vollständig vorbereitet (alle Pfade der PWA sind relativ und funktionieren auch unter `https://<benutzername>.github.io/<repository-name>/`).

### Einmalige Einrichtung in 3 Schritten
1. **Neues GitHub-Repository anlegen** (z. B. `skd-audio-guide`, auf *Public* stellen – ohne automatisches README).
2. **Projektordner hochladen** (entweder per GitHub Desktop / Web-Upload oder im Terminal im Projektordner):
   ```powershell
   git init -b main
   git add .
   git commit -m "Initial commit: SKD Audio-Guide PWA"
   git remote add origin https://github.com/<DEIN-BENUTZERNAME>/<DEIN-REPO>.git
   git push -u origin main
   ```
3. **GitHub Pages aktivieren:**
   * Auf GitHub im Repository auf **Settings → Pages** öffnen.
   * Unter **Build and deployment → Source** die Option **GitHub Actions** auswählen.
   * Nach ca. 30–60 Sekunden ist die App unter `https://<DEIN-BENUTZERNAME>.github.io/<DEIN-REPO>/` per HTTPS erreichbar.

Danach aktualisiert sich die Website bei jedem neuen Push (z. B. wenn Sie später Bilder in `/images` und MP3s in `/audio` ergänzen) vollautomatisch. Auf dem Smartphone öffnen, auf **„Alle Inhalte für Offline-Nutzung laden“** tippen und optional über „Zum Home-Bildschirm hinzufügen“ als App installieren.
