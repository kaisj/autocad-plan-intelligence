# KJL AutoCAD Plan Intelligence

Dashboard React/SVG interactif et bridge AutoCAD .NET (C#) pour lire nativement les plans DWG/DXF (zones, hachures, calques, textes), suivre l'avancement des travaux par lot et contrôler la qualité géométrique.

> Documentation complète : [GUIDE.md](./GUIDE.md)

## Architecture

| Brique | Dossier | Rôle |
| --- | --- | --- |
| Plugin AutoCAD C# | `autocad-bridge/` | Extraction native de la base DWG, métadonnées (ExtensionDictionary), serveur local HTTP/WS `127.0.0.1:5080` |
| Serveur applicatif | `server.ts` | Express + WebSocket, persistance `.kjl-data/workspace-store.json`, API REST, export ZIP |
| Interface React | `src/` | Vite + React 19 + TypeScript + Tailwind, viewer SVG vectoriel, KPI, lots, anomalies, exports |
| Studio Airport (v2) | `src/studio/` | Schéma IR v2, 13 moteurs (zonage, circulation, BHS, scénarios…), 14 modules, entrée `studio.html` |
| Coque Desktop | `electron/` | Fenêtre Windows autonome (Electron + electron-builder) |

## Prérequis

- Windows 10/11
- Node.js 20+ et npm 10+
- AutoCAD 2015 ou 2024–2027 + SDK .NET (`net48` ou `net8.0-windows`/`net10.0-windows`) pour compiler le bridge

## Démarrage rapide

```powershell
npm install
npm run dev
```

Ouvrir `http://localhost:3000` (bascule automatique sur le port libre suivant si occupé).

## Scripts

| Commande | Description |
| --- | --- |
| `npm run dev` | Serveur Express + Vite + WebSocket |
| `npm run build` | Build production du frontend dans `dist/` |
| `npm start` | Serveur en mode production |
| `npm run lint` | Vérification TypeScript (`tsc --noEmit`) |
| `npm test` | Tests v1 (`node:test`) |
| `npm run test:studio` | Tests v2 (Vitest) |
| `npm run test:all` | Les deux suites |
| `npm run dev:studio` | Studio v2 seul via Vite (port 5174) |
| `npm run bridge:deploy` | Compile et déploie le plugin `.bundle` dans AutoCAD |
| `npm run bridge:deploy:autostart` | Idem avec démarrage automatique du bridge |

## Airport Studio (v2)

Le studio « KJL Airport Terminal & Plan Intelligence » est servi sur `/studio` (entrée multi-page `studio.html`, code dans `src/studio/`). Il apporte le schéma IR v2, le zonage fonctionnel, la circulation Landside/Airside, les flux passagers, le BHS, les scénarios, l'animation, les capacités et l'avancement.

État de l'intégration (WP0) :

- le dashboard historique reste servi sur `/` et n'est pas modifié ;
- le studio utilise pour l'instant `localStorage` et les données de démonstration (`DEMO DATA`) ;
- le bridge C# v2 est encore un squelette (`/api/v2/health`) : l'extraction DWG réelle reste assurée par le bridge v1 (WP2) ;
- l'export Excel utilise `xlsx@0.18.5` (CVE connues, chemin d'écriture uniquement) : remplacement prévu en WP5.

## Bridge AutoCAD

```powershell
npm run bridge:deploy
```

Le script `autocad-bridge/deploy-bridge.ps1` détecte les installations AutoCAD présentes, compile `Kjlsmartplanbridge.dll` pour chaque version et installe le bundle dans `%APPDATA%\Autodesk\ApplicationPlugins\KjlsmartplanBridge.bundle\`.

Commandes AutoCAD disponibles : `STARTDASHBOARD`, `STOPDASHBOARD`, `SYNCDASHBOARD`, `SELECTZONE`, `SHOWZONE`, `EXPORTPLANJSON`, `EXPORTSELECTEDJSON`, `VALIDATEDASH`, `DASHSTATUS`.

## Desktop (Electron)

```powershell
npm run build
cd electron
npm install
npm start
```

Installeur Windows : `npm run dist:win` dans `electron/`.

## Licence

Projet privé KJL Engineering — dépôt public à titre de référence.
