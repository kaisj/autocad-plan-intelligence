# KJL AutoCAD .NET Bridge (`Kjlsmartplan` / `KjlsmartplanBridge.bundle`)

Native AutoCAD C# plugin connecting an active AutoCAD DWG directly to the KJL Plan Intelligence React + SVG dashboard over localhost REST + WebSocket (`127.0.0.1:5080`).

## Prerequisites (Windows 10/11)

- **Autodesk AutoCAD** 2015 or 2024 (`.NET Framework 4.8`) and/or AutoCAD 2025–2027 (`.NET 8.0 Windows`)
- **.NET 8.0+ SDK** (or Visual Studio 2022 v17.8+ with ".NET desktop development")
- AutoCAD Managed SDK Assemblies (`acdbmgd.dll`, `acmgd.dll`, `accoremgd.dll` from your AutoCAD installation directory)

## Build Instructions

### Option 1 — Automatic Build & Deployment (`.bundle`, zero manual `NETLOAD`)

Run once from the project root (or click **Auto-Deploy to AutoCAD** in **Bridge & Technique**):

```powershell
# Compile and install KjlsmartplanBridge.bundle into %APPDATA%\Autodesk\ApplicationPlugins\
npm run bridge:deploy

# Same, with automatic bridge startup when AutoCAD opens:
npm run bridge:deploy:autostart
```

AutoCAD 2015 and 2024–2027 will load `Kjlsmartplanbridge.dll` automatically on startup without running `NETLOAD`.

### Option 2 — Build local DLLs only (`autocad-bridge/dist/`)

```powershell
powershell -ExecutionPolicy Bypass -File autocad-bridge/build-bridge.ps1
```

### Option 3 — Manual `dotnet build`

```powershell
# For AutoCAD 2025 / 2026 / 2027 (.NET 8)
dotnet build autocad-bridge/src/KjlAutoCadBridge.csproj -c Release -f net8.0-windows -p:AcadSdkDir="C:\Program Files\Autodesk\AutoCAD 2025"

# For AutoCAD 2015 or 2024 (.NET Framework 4.8)
dotnet build autocad-bridge/src/KjlAutoCadBridge.csproj -c Release -f net48 -p:AcadSdkDir="C:\Program Files\Autodesk\AutoCAD 2024"
```

## Loading & Running in AutoCAD

1. If you used **Option 1**, restart AutoCAD — the plugin loads automatically! Otherwise run `NETLOAD` and select `Kjlsmartplanbridge.dll`.
2. Open your engineering `.dwg` file in AutoCAD.
3. Run `STARTDASHBOARD` in the AutoCAD command line (skipped automatically if deployed with `-AutoStart`).
4. In the dashboard's **Bridge & Technique** panel, click **Auto-Detect AutoCAD Session** (or paste the **Session Bearer Token** next to `http://127.0.0.1:5080`).

## Supported AutoCAD Commands

| Command | Description |
|---|---|
| `STARTDASHBOARD` | Starts the localhost HTTP + WebSocket bridge and issues a session Bearer token |
| `STOPDASHBOARD` | Detaches database watchers and stops the local bridge safely |
| `SYNCDASHBOARD` | Forces a full re-extraction of the active DWG and pushes updates via WebSocket |
| `SELECTZONE` | Prompts for a Zone UUID or AutoCAD Handle and highlights it in the DWG |
| `SHOWZONE` | Zooms the active AutoCAD viewport directly to the target Zone |
| `EXPORTPLANJSON` | Writes a Schema v1.0 `.kjl-plan.json` file alongside the active DWG |
| `EXPORTSELECTEDJSON` | Prompts to select Lines, Arcs, Polylines, Circles, or Text and exports WCS/unit-normalized IR JSON (`*.selection.ir.json`) |
| `VALIDATEDASH` | Runs extraction diagnostics and reports area, unit, and boundary warnings |

## HTTP API — DWG import endpoints

| Endpoint | Description |
|---|---|
| `POST /api/v1/document/open` | Opens a `.dwg` in AutoCAD (activates it if already open). Body: `{ "path": "C:\\Plans\\Terminal.dwg", "readOnly": true }`. Returns `{ ok, opened, alreadyOpen, document: { name, path } }`. |
| `POST /api/v1/document/export-dxf` | Serializes a DWG database to DXF via `Database.DxfOut` (precision 16, current version). Body: `{ "source": "active" }` for the `MdiActiveDocument`, or `{ "source": "path", "sourcePath": "C:\\Plans\\Terminal.dwg" }` to read the file through a `SideDatabase` (`ReadDwgFile`) without touching the session. Optional `outputPath` writes the DXF to disk; `returnContent: true` additionally returns the DXF as base64 (`dxfBase64`, limit 64 MB) so the web app can feed it to `dxfParser.ts` (layers, texts, blocks, DWG handles and `$INSUNITS` preserved). |
| `POST /api/dwg/read` | Native IR extraction of a DWG (SideDatabase -> Schema v1.0 plan JSON). |

These endpoints power the dashboard's single **Import Drawing** button (plan manager; DWG & DXF). All require the loopback Bearer session token. `/api/health` advertises them in its `capabilities` array. Redeploy after pulling (`npm run bridge:deploy` with AutoCAD closed).

## Formal Intermediate Representation Schema

The C# plugin outputs conform to `schema/kjl-cad-ir.schema.json` (JSON Schema Draft 2020-12), preserving IEEE-754 double-precision coordinates, WCS/UCS/OCS coordinate frames, explicit `$INSUNITS` conversion factors, AutoCAD Handles, and persistent Extension Dictionary UUIDs.
