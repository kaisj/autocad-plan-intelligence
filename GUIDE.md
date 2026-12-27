# Guide Complet — KJL AutoCAD Native Plan Intelligence

Application full-stack bilingue (**FR / EN**) de lecture, vectorisation SVG native, classification par lots, contrôle qualité géométrique et suivi d’avancement bidirectionnel entre **Autodesk AutoCAD (.DWG)** et le navigateur (**React + Node.js/Express + WebSocket + Electron**).

---

## Table des matières

1. [Vue d’ensemble & Architecture](#1-vue-densemble--architecture)
2. [Installation & Démarrage rapide (Web / Windows)](#2-installation--démarrage-rapide-web--windows)
3. [Lancement en mode Desktop (Electron)](#3-lancement-en-mode-desktop-electron)
4. [Importer et lire des fichiers CAD (.DXF, .JSON, .DWG)](#4-importer-et-lire-des-fichiers-cad-dxf-json-dwg)
5. [Installer, compiler et lancer le Bridge AutoCAD C# (.NET)](#5-installer-compiler-et-lancer-le-bridge-autocad-c-net)
6. [Guide d’utilisation des 5 espaces de travail](#6-guide-dutilisation-des-5-espaces-de-travail)
7. [Modes de synchronisation, sécurité & conflits](#7-modes-de-synchronisation-sécurité--conflits)
8. [Exports professionnels (CSV, Excel XLSX, SVG, PDF, JSON)](#8-exports-professionnels-csv-excel-xlsx-svg-pdf-json)
9. [Structure du code & API REST / WebSocket](#9-structure-du-code--api-rest--websocket)
10. [Dépannage (Windows, Ports, AutoCAD, npm)](#10-dépannage-windows-ports-autocad-npm)

---

## 1. Vue d’ensemble & Architecture

L’écosystème repose sur trois briques indépendantes mais connectées :

1. **Plugin AutoCAD C# (.NET) — `autocad-bridge/`**
   - S’exécute directement dans AutoCAD (2015 / 2024–2027) via `NETLOAD` ou bundle auto-chargé.
   - Lit la base DWG native (WCS, unités `$INSUNITS`, `Polyline`, `Arc`, `Circle`, `Hatch` avec îlots/trous, `DBText`/`MText`), attribue un **UUID permanent** dans l’`ExtensionDictionary` + conserve le **Handle AutoCAD**.
   - Expose un serveur local `http://127.0.0.1:5080` + WebSocket `/ws` protégé par Bearer Token.

2. **Serveur Workspace Node.js / Express — `server.ts`**
   - Sert l’application React/Vite, persiste les données sur disque dans `.kjl-data/workspace-store.json`, gère la synchronisation temps réel WebSocket, la détection d’anomalies, les règles de lots et génère le package ZIP complet.

3. **Interface React + SVG natif — `src/`**
   - Rendu 100 % vectoriel SVG sans perte de précision numérique (coordonnées IEEE-754 converties explicitement avec inversion d’axe Y `svgY = -wcsY`).
   - Zéro rasterisation : zoom/pan fluide, sélection simple et multi-sélection (`Maj+Clic`), outil de mesure WCS, symbologie dynamique et exports vectoriels/bureautiques.

---

## 2. Installation & Démarrage rapide (Web / Windows)

### Prérequis
- **Node.js** 20+ (compatible Node 22 / 24)
- **npm** 10+

### Installation et lancement
```powershell
# 1. Installer les dépendances
npm install

# 2. Lancer le serveur de développement (Express + Vite + WebSocket)
npm run dev
```

Le serveur démarre automatiquement sur `http://localhost:3000` (ou bascule automatiquement sur `3001`, `3002`, etc. si le port 3000 est déjà utilisé). Ouvrez le lien `http://localhost:<port>` affiché dans le terminal.

### Scripts disponibles (`package.json`)
| Commande | Description |
|---|---|
| `npm run dev` | Lance `server.ts` avec Vite en mode développement |
| `npm run build` | Compile le frontend dans `dist/` pour la production |
| `npm run start` | Lance `server.ts` en production (`NODE_ENV=production`) |
| `npm run lint` | Vérifie le typage TypeScript (`tsc --noEmit`) |

---

## 3. Lancement en mode Desktop (Electron)

Le dossier `electron/` permet d’exécuter l’application comme un logiciel Windows autonome (avec port dynamique libre détecté au lancement).

```powershell
# 1. Compiler le frontend si vous lancez en mode packagé
npm run build

# 2. Installer Electron dans le dossier electron/ (si ce n'est pas déjà fait)
cd electron
npm install electron electron-builder --save-dev

# 3. Lancer la fenêtre Desktop
npm start

# 4. (Optionnel) Générer l'installeur Windows (.exe NSIS + Portable) dans release/
npm run dist:win
```

---

## 4. Importer et lire des fichiers CAD (.DWG, .DXF) et .JSON (séparés)

L’interface sépare strictement **l’import CAD natif (`.DWG` / `.DXF`)** de **l’échange `.JSON` (Contrat IR v1.0)** dans l’onglet **Bridge & Technique** :

### Méthode A0 — Bouton « Importer DWG via Bridge » (gestionnaire de plans, conversion DXF via `DxfOut`)

C’est le flux recommandé lorsque **AutoCAD est connecté sous Windows** : le bouton **Importer DWG via Bridge** (dans le gestionnaire de plans, à côté du sélecteur de document, et dans l’onglet Bridge) ouvre une modale permettant de choisir :

- **DWG actif dans AutoCAD** : le Bridge exporte le document ouvert (`MdiActiveDocument`) via `Database.DxfOut` ;
- **Fichier `.dwg` choisi** : saisissez le chemin absolu sur le poste AutoCAD (ex. `C:\Plans\Terminal_T1.dwg`). Le fichier est lu via une `SideDatabase` (`ReadDwgFile` + `DxfOut`) **sans ouvrir** AutoCAD ; l’option *« Ouvrir aussi le DWG dans AutoCAD »* appelle d’abord `POST /api/v1/document/open` (lecture seule par défaut).

Le DXF temporaire (haute précision, `precision = 16`, version courante) est renvoyé au navigateur puis injecté automatiquement dans l’analyseur existant (`src/cad/dxfParser.ts`) : **calques, textes, blocs, poignées DWG et unités (`$INSUNITS`) sont conservés**, puis le plan est activé/persisté comme un import DXF classique.

| Étape | Endpoint Bridge (C#) | Endpoint serveur (workspace) |
| --- | --- | --- |
| Ouvrir / activer un DWG (optionnel) | `POST /api/v1/document/open` `{ path, readOnly }` | (via l’étape suivante) |
| Exporter en DXF temporaire | `POST /api/v1/document/export-dxf` `{ source: "active"\|"path", sourcePath?, outputPath?, returnContent: true, precision? }` | `POST /api/cad/import-dwg-via-bridge` `{ source, sourcePath?, openInAutoCad?, readOnly? }` → `{ dxfBase64, fileName, dxfBytes }` |

Notes : sans `returnContent`, le Bridge écrit simplement le DXF à `outputPath` sur le poste Windows. Le retour inline est limité à 64 Mo de DXF. **Sans AutoCAD Windows** (navigateur seul ou serveur Linux), le `.dwg` binaire reste illisible : utilisez la Méthode B (`.DXF`) — ou un convertisseur externe (ODA File Converter / LibreDWG) avant l’import. Après mise à jour du code C#, redéployez la DLL (`npm run bridge:deploy`, AutoCAD fermé).

### Méthode A — Importer un fichier `.DWG` natif (via Bridge DLL `.bundle`)
1. Assurez-vous d’avoir déployé le plugin AutoCAD une fois via `npm run bridge:deploy` (ou le bouton **Déployer dans AutoCAD**).
2. Dans **Bridge & Technique → Import CAD natif (.DWG AutoCAD Bridge & .DXF)** :
   - Cliquez sur **Importer .DWG (Bridge DLL)** et sélectionnez votre fichier `.dwg` :
     - Si AutoCAD est ouvert avec le Bridge actif, la DLL `.bundle` lit directement le `.dwg` via `POST /api/dwg/read` (`Database.ReadDwgFile`).
     - Si AutoCAD est fermé, le serveur lance automatiquement **`accoreconsole.exe`** en tâche de fond avec la DLL `.bundle` déployée (`EXPORTPLANJSONTO`) pour extraire toute la géométrie et les entités de fond.
   - Ou cliquez sur **Lire DWG ouvert dans AutoCAD** pour synchroniser instantanément le dessin actuellement actif dans AutoCAD.

### Méthode B — Importer directement un fichier `.DXF` (sans AutoCAD)
1. Dans AutoCAD (ou tout logiciel CAO), exportez votre dessin au format **AutoCAD DXF** (`ASCII DXF`).
2. Dans **Bridge & Technique → Import CAD natif**, cliquez sur **Importer .DXF**.
   - Le parseur (`src/cad/dxfParser.ts`) lit les entités `LWPOLYLINE`, `POLYLINE`, `CIRCLE`, `ARC`, `LINE`, `TEXT`, `MTEXT`, les `bulges` (arcs dans polylignes), les calques (`$INSUNITS`, `LAYER`) et calcule les surfaces/périmètres exacts dans le viewer SVG.

### Méthode C — Importer / Exporter un fichier `.JSON` (Contrat IR v1.0)
1. Depuis AutoCAD avec le plugin chargé, lancez `EXPORTPLANJSON` (plan complet) ou `EXPORTSELECTEDJSON` (sélection manuelle).
2. Dans **Bridge & Technique → Échange JSON (Contrat IR Schema v1.0)**, cliquez sur **Importer .JSON (Plan IR)** et chargez le fichier `.json`.

> **Plans de démonstration intégrés** : Le sélecteur de document en haut à gauche permet déjà de basculer entre des plans pré-chargés (ex. *Zone Côté Ville / Curbside Arrangement*, *Voirie / VRD*, *Bâtiment*).

---

## 5. Installer, compiler et lancer le Bridge AutoCAD C# (.NET)

Le code source C# complet se trouve dans `autocad-bridge/` (également téléchargeable en un clic via **Bridge & Technique → Télécharger Package complet (C# + Electron + Plan)**).

### Prérequis (Windows 10/11)
- **Autodesk AutoCAD** 2015 ou 2024 (`.NET Framework 4.8`), 2025–2026 (`.NET 8.0 Windows`), et/ou 2027 (`.NET 10.0 Windows`)
- **SDK .NET 8.0 / 10.0+** (ou Visual Studio 2022 avec développement Desktop .NET)

### Déploiement automatique en 1 clic (recommandé — sans `NETLOAD` manuel)

Le script `autocad-bridge/deploy-bridge.ps1` détecte automatiquement toutes vos versions d’AutoCAD (**2015, 2024, 2025, 2026, 2027**), compile les DLL correspondantes et installe le bundle officiel Autodesk dans `%APPDATA%\Autodesk\ApplicationPlugins\KjlsmartplanBridge.bundle\` :

- **Depuis l’interface web** (lorsque `npm run dev` tourne en local sur Windows) : onglet **Bridge & Technique → Déployer dans AutoCAD (2015, 2024–2027)**.
- **Ou depuis le terminal** (fermez AutoCAD avant pour éviter le verrouillage des DLL, ou ajoutez `-CloseAutoCAD`) :
  ```powershell
  # Déploiement automatique (.bundle)
  npm run bridge:deploy

  # Déploiement + démarrage automatique du bridge à l'ouverture d'AutoCAD
  npm run bridge:deploy:autostart

  # Si AutoCAD est ouvert et verrouille la DLL :
  powershell -NoProfile -ExecutionPolicy Bypass -File autocad-bridge/deploy-bridge.ps1 -AutoStart -CloseAutoCAD
  ```

Une fois déployé, **redémarrez AutoCAD** : le plugin se charge automatiquement (aucun `NETLOAD` requis). Cliquez ensuite sur **Auto-détecter session AutoCAD** dans **Bridge & Technique** pour vous connecter instantanément sans copier le token.

### Compilation manuelle (optionnel)

```powershell
# Générer uniquement les DLL locales dans autocad-bridge/dist/
powershell -ExecutionPolicy Bypass -File autocad-bridge/build-bridge.ps1

# Ou compiler une version précise :
dotnet build autocad-bridge/src/KjlAutoCadBridge.csproj -c Release -f net8.0-windows -p:AcadSdkDir="C:\Program Files\Autodesk\AutoCAD 2025"
dotnet build autocad-bridge/src/KjlAutoCadBridge.csproj -c Release -f net48 -p:AcadSdkDir="C:\Program Files\Autodesk\AutoCAD 2015"
```

### Connexion manuelle dans AutoCAD
1. Si vous n’avez pas utilisé le déploiement automatique `.bundle`, tapez `NETLOAD` dans AutoCAD et sélectionnez `Kjlsmartplanbridge.dll`.
2. Tapez **`STARTDASHBOARD`** dans la ligne de commande AutoCAD (inutile si déployé avec `AutoStart`).
3. Dans **Bridge & Technique**, cliquez sur **Auto-détecter session AutoCAD** (ou collez le **Bearer Token** à côté de `http://127.0.0.1:5080`).

### Commandes AutoCAD disponibles
| Commande | Action |
|---|---|
| `STARTDASHBOARD` | Démarre le bridge HTTP + WebSocket (`127.0.0.1:5080`) et génère le token |
| `STOPDASHBOARD` | Détache les écouteurs DWG et arrête proprement le bridge |
| `SYNCDASHBOARD` | Force une ré-extraction complète du DWG et pousse vers React |
| `SELECTZONE` | Demande un UUID ou Handle AutoCAD et sélectionne l’objet dans le DWG |
| `SHOWZONE` | Zoome la vue AutoCAD directement sur la zone ciblée |
| `EXPORTPLANJSON` | Exporte le plan complet au format `.kjl-plan.json` à côté du `.dwg` |
| `EXPORTSELECTEDJSON` | Exporte une sélection manuelle (Lignes, Arcs, Polylignes, Cercles, Textes) en JSON IR |
| `VALIDATEDASH` | Lance les diagnostics d’extraction (unités, surfaces, contours) dans AutoCAD |
| `DASHSTATUS` | Affiche le statut courant du bridge et du mode de sécurité |

---

## 6. Guide d’utilisation des 5 espaces de travail

La barre supérieure propose un switch instantané **FR / EN**, un thème **Clair / Sombre**, le sélecteur de plan actif, le mode de sécurité et **5 onglets** :

### 1. `Plan & Zones` (Vue principale)
- **Panneau gauche (Calques, Lots & Filtres)** :
  - Arborescence **Projet / Lots** : créer un lot, filtrer ou **Isoler** un lot.
  - Contrôle des **Calques AutoCAD** (afficher/masquer individuellement, tout afficher/masquer, opacité du fond de plan).
  - Recherche instantanée par code, handle AutoCAD, lot ou entreprise ; filtres par catégorie, statut et état de validation.
- **Canvas SVG central (`SvgPlanViewer`)** :
  - **Navigation** : molette pour zoomer vers le curseur, glisser-déposer pour déplacer (pan), boutons `+ / - / Ajuster à l’écran`.
  - **Sélection** : clic sur une zone pour l’inspecter ; **`Maj + Clic`** pour la multi-sélection (calcule surface cumulée, périmètre cumulé et avancement pondéré).
  - **Outil mesure WCS** : mesure de distance réelle en coordonnées AutoCAD.
  - **Affichage des surfaces** : affiche/masque les étiquettes de code & surface directement sur les zones.
  - **7 modes de symbologie** : *Par lot*, *Par catégorie*, *Par calque*, *Par statut*, *Par palier %*, *Par entreprise*, *Couleur libre* + **Légende dynamique** interactive.
  - **Apparence & Seuils** (icône réglages) : personnalisation des paliers de pourcentage, couleurs, statuts personnalisés et méthode de calcul des KPIs (pondéré par surface ou moyenne simple).
- **Inspecteur droit (`ZoneInspectorPanel`)** :
  - Géométrie AutoCAD native (surface nette, périmètre, calque, élévation Z, centroïde WCS, topologie/trous, niveau de confiance, statut de validation).
  - Formulaire de suivi : avancement (%), statut, lot affecté, entreprise, responsable, dates début/fin, observations terrain, historique complet.
  - Boutons **Zoom AutoCAD** / **Sélectionner** (pilotage du DWG via Bridge) et **Enregistrer (App DB)** / **Écrire vers AutoCAD**.
- **Tiroir inférieur (`BottomDiagnosticsDrawer`)** : journal de synchronisation temps réel (`AutoCAD → React` / `React → AutoCAD`), diagnostics DWG et compteur de révisions.

### 2. `Détection & Lots`
- Moteur de **règles automatiques** pour détecter et classifier les zones en masse selon le nom de calque, les textes associés (`DBText`/`MText`), les préfixes de code, la surface min/max ou la géométrie.
- Prévisualisation des zones correspondantes avant application, affectation groupée de lots/statuts/entreprises et bouton **Annuler (Undo)** pour revenir en arrière.

### 3. `Anomalies & Validation`
- Détection automatique des anomalies CAO/métier :
  - Polyligne ouverte (`OPEN_POLYLINE`)
  - Surface nulle ou micro-polygone (`ZERO_OR_TINY_AREA`)
  - Auto-intersection (`SELF_INTERSECTION`)
  - Doublon géométrique / chevauchement (`DUPLICATE_GEOMETRY`)
  - Calque ou lot manquant / code inconnu
- Workflow de validation QA par zone : **Validé**, **À vérifier**, **Anomalie**, avec centrage direct sur la zone dans le plan.

### 4. `KPIs & Exports`
- Tableau de bord analytique : surface totale, surface réalisée équivalente, avancement global (pondéré par $m^2$ ou simple), répartition par lots, entreprises et statuts.
- Accès direct à tous les exports.

### 5. `Bridge & Technique`
- Connexion au serveur Workspace ou au Bridge C# local (`127.0.0.1:5080`), bascule **Mode Hors ligne** avec sauvegarde/restauration de snapshot navigateur (`localStorage`).
- **Import .DXF / .JSON**, bouton **+10% CAD Push** pour tester la réception WebSocket temps réel.
- **Suite de validation géométrique analytique (9 tests)** vérifiant rectangles, polygones en L, cercles, arcs/bulges, polygones à trous (îlots) et transformation WCS → SVG.
- Visualiseur intégré du contrat JSON Schema (`kjl-cad-ir.schema.json`) et du code `SelectionExporter.cs`.
- Téléchargement du **Package complet ZIP** (Plugin C# + Electron + Plan actif).

---

## 7. Modes de synchronisation, sécurité & conflits

Le sélecteur en haut à droite protège le fichier DWG contre toute écriture accidentelle :

1. **`Lecture seule (Sécurisé)` (`READ_ONLY`)** — Mode par défaut. Toute modification saisie dans l’interface est enregistrée uniquement dans la base applicative (`.kjl-data/workspace-store.json`) ; l’écriture vers le DWG AutoCAD est bloquée.
2. **`Synchro contrôlée` (`CONTROLLED_SYNC`)** — Autorise l’écriture des métadonnées de suivi vers l’`ExtensionDictionary` AutoCAD avec contrôle de révision.
3. **`Synchro avancée` (`ADVANCED_SYNC`)** — Autorise la synchronisation bidirectionnelle complète et les commandes CAD (`SELECTZONE`, `SHOWZONE`).

### Gestion des conflits de révision
Chaque zone possède un numéro de `revision` et un `fingerprint`. Si une zone a été modifiée dans AutoCAD pendant que vous l’éditiez dans le dashboard, le serveur renvoie une erreur HTTP `409 Conflict` et ouvre une fenêtre modale permettant de **conserver la version AutoCAD** ou de **forcer l’écrasement depuis le Dashboard**.

---

## 8. Exports professionnels (CSV, Excel XLSX, SVG, PDF, JSON)

Disponibles depuis **KPIs & Exports** et **Bridge & Technique** :

- **Export CSV** : tableau complet des zones (UUID, Handle, Code, Nom, Lot, Calque, Surface, Périmètre, Statut, Avancement %, Entreprise, Dates, Validation).
- **Export Excel (`.xlsx` / SpreadsheetML)** : classeur multi-feuilles prêt pour l’analyse de chantier.
- **Export SVG avec légende** : plan vectoriel natif haute précision incluant la symbologie active et sa légende dynamique.
- **Mise en page PDF (`PrintPdfModal`)** : aperçu d’impression paramétrable (format A4/A3, orientation Paysage/Portrait, cartouche projet, légende, KPIs) imprimable/exportable en PDF via le navigateur.
- **Export JSON Plan (`.kjl-plan.json`)** & **Rapport d’Audit JSON** (anomalies + statistiques de détection).

---

## 9. Structure du code & API REST / WebSocket

### Arborescence principale
```text
├── server.ts                          # Serveur Express + WebSocket + persistance disque
├── vite.config.ts                     # Configuration Vite (alias @, dev/prod)
├── package.json                       # Dépendances & scripts npm
├── GUIDE.md                           # Ce guide complet
├── autocad-bridge/
│   ├── KjlAutoCadBridge.sln           # Solution Visual Studio C#
│   ├── README.md                      # Instructions rapides du plugin C#
│   ├── schema/kjl-cad-ir.schema.json  # Schéma JSON officiel Draft 2020-12
│   └── src/                           # Sources C# (.NET 8 & .NET 4.8)
├── electron/
│   ├── main.cjs                       # Processus principal Electron (port dynamique)
│   ├── preload.cjs                    # Bridge preload sécurisé
│   └── package.json                   # Configuration electron-builder Windows
└── src/
    ├── App.tsx                        # Orchestration état global, WebSocket, modales
    ├── cad/
    │   ├── geometryEngine.ts          # Calculs d'aire, périmètre, bulge, trous, SVG viewBox
    │   ├── dxfParser.ts               # Parseur DXF ASCII natif -> PlanDocument
    │   ├── anomalyDetector.ts         # Détection des anomalies géométriques & métier
    │   ├── ruleEngine.ts              # Règles de classification automatique par lots
    │   ├── geometryValidator.ts       # Suite de 9 tests analytiques géométriques
    │   └── samplePlans.ts             # Plans de démonstration intégrés
    ├── components/                    # Composants UI (Viewer SVG, Inspecteur, Dashboards...)
    ├── i18n/translations.ts           # Dictionnaire bilingue FR / EN
    ├── server/workspaceStore.ts       # Persistance JSON sur disque (.kjl-data/)
    ├── services/bridgeClient.ts       # Client REST + gestion conflits HTTP 409
    ├── types/cad.ts                   # Contrats TypeScript du schéma IR v1.0
    └── utils/exportTools.ts           # Générateurs CSV, XLSX, SVG, JSON
```

### Endpoints principaux (`server.ts`)
- `GET /api/health` — État du serveur et document actif.
- `GET /api/session` — Token Bearer de session, mode de sécurité et préférences.
- `GET /api/documents` · `POST /api/documents/switch` · `POST /api/documents/import` — Catalogue, changement et import de plans.
- `GET /api/plan` · `POST /api/sync` — Plan actif et synchronisation complète.
- `PATCH /api/zones/:uuid/metadata` — Mise à jour d’une zone (contrôle de révision `expectedRevision`).
- `PUT /api/rules` · `POST /api/lots` · `POST /api/zones/batch` — Règles et opérations par lots.
- `GET /api/bridge-package` — Téléchargement du ZIP complet (`autocad-bridge` + `electron` + plan actif).
- `WS /ws?token=<TOKEN>` — Flux temps réel (`zone:updated`, `plan:updated`, `document:switched`, `safety:changed`, `preferences:updated`).

---

## 10. Dépannage (Windows, Ports, AutoCAD, npm)

- **Le lien `http://0.0.0.0:3000` ne s’ouvre pas sur Windows** :
  Utilisez toujours **`http://localhost:3000`** (ou le port affiché après `Local:` dans le terminal). Le serveur choisit automatiquement le prochain port libre (`3001`, `3002`, etc.) si `3000` est occupé.
- **Erreur `npm install` (`ERESOLVE ... esbuild`)** :
  Vérifiez que `package.json` contient `"esbuild": "^0.28.0"` dans `devDependencies`, puis relancez `npm install`.
- **Échec de connexion au Bridge AutoCAD (`127.0.0.1:5080`)** :
  1. Vérifiez qu’AutoCAD est ouvert et que `STARTDASHBOARD` a bien été exécuté après `NETLOAD`.
  2. Vérifiez que le **Bearer Token** copié correspond à la session AutoCAD en cours (un nouveau token est généré à chaque `STARTDASHBOARD`).
  3. En cas de blocage CORS ou réseau depuis un navigateur HTTPS distant, lancez l’application web en local (`npm run dev` sur `http://localhost:3000`) ou via **Electron**.
- **Erreur de compilation C# (`acdbmgd.dll` introuvable)** :
  Passez explicitement le chemin de votre installation AutoCAD via `-p:AcadSdkDir="C:\Program Files\Autodesk\AutoCAD 20XX"`.
