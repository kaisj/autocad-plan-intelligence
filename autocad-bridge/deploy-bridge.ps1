param(
    [switch]$AutoStart,
    [switch]$NoAutoStart,
    [switch]$CloseAutoCAD,
    [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}
$EnableAutoStart = if ($NoAutoStart) { $false } elseif ($AutoStart) { $true } else { $true }

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Csproj = Join-Path $ScriptDir "src\KjlAutoCadBridge.csproj"
$BundleName = "KjlsmartplanBridge.bundle"
$PluginsRoot = Join-Path $env:APPDATA "Autodesk\ApplicationPlugins"
$BundleDir = Join-Path $PluginsRoot $BundleName
$ContentsDir = Join-Path $BundleDir "Contents"
$LegacyBundleDir = Join-Path $PluginsRoot "KjlAutoCadBridge.bundle"

if ($CloseAutoCAD) {
    $runningAcad = Get-Process -Name "acad" -ErrorAction SilentlyContinue
    if ($runningAcad) {
        Write-Host "[INFO] Fermeture des instances AutoCAD en cours ($($runningAcad.Count))..." -ForegroundColor Yellow
        $runningAcad | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
    }
}

if ($Uninstall) {
    if (Test-Path $BundleDir) {
        try {
            Remove-Item -Recurse -Force $BundleDir
            Write-Host "[OK] Bundle supprime : $BundleDir" -ForegroundColor Green
        } catch {
            Write-Host "[ERROR] Impossible de supprimer $BundleDir : fermez AutoCAD d'abord (ou passez -CloseAutoCAD)." -ForegroundColor Red
            exit 1
        }
    } else {
        Write-Host "[INFO] Aucun bundle installe a : $BundleDir" -ForegroundColor Yellow
    }
    exit 0
}

$Targets = @(
    @{ Year = "2015"; Frameworks = @("net48");                                               SeriesMin = "R20.0"; SeriesMax = "R20.9"; DefaultDir = "C:\Program Files\Autodesk\AutoCAD 2015" },
    @{ Year = "2024"; Frameworks = @("net48");                                               SeriesMin = "R24.0"; SeriesMax = "R24.9"; DefaultDir = "C:\Program Files\Autodesk\AutoCAD 2024" },
    @{ Year = "2025"; Frameworks = @("net8.0-windows");                                      SeriesMin = "R25.0"; SeriesMax = "R25.0"; DefaultDir = "C:\Program Files\Autodesk\AutoCAD 2025" },
    @{ Year = "2026"; Frameworks = @("net8.0-windows");                                      SeriesMin = "R25.1"; SeriesMax = "R25.1"; DefaultDir = "C:\Program Files\Autodesk\AutoCAD 2026" },
    @{ Year = "2027"; Frameworks = @("net10.0-windows", "net9.0-windows", "net8.0-windows"); SeriesMin = "R25.2"; SeriesMax = "R26.9"; DefaultDir = "C:\Program Files\Autodesk\AutoCAD 2027" }
)

$DotnetCmd = Get-Command dotnet -ErrorAction SilentlyContinue
if (-not $DotnetCmd) {
    Write-Host "[ERROR] Le SDK .NET (commande 'dotnet') est introuvable dans PATH." -ForegroundColor Red
    Write-Host "Installez le .NET 8 SDK depuis https://dotnet.microsoft.com/download puis redemarrez votre terminal." -ForegroundColor Yellow
    exit 1
}

try {
    $dotnetVer = (& dotnet --version 2>$null | Out-String).Trim()
    if ($dotnetVer) {
        Write-Host "[INFO] .NET SDK detecte : $dotnetVer" -ForegroundColor Cyan
    }
} catch {}

function Find-AcadDir($year, $defaultDir) {
    if (Test-Path (Join-Path $defaultDir "acdbmgd.dll")) {
        return $defaultDir
    }

    # Search Windows Registry (HKLM) for custom AutoCAD install paths
    $regRoots = @(
        "HKLM:\SOFTWARE\Autodesk\AutoCAD",
        "HKLM:\SOFTWARE\WOW6432Node\Autodesk\AutoCAD"
    )
    foreach ($root in $regRoots) {
        if (-not (Test-Path $root)) { continue }
        $keys = Get-ChildItem $root -Recurse -ErrorAction SilentlyContinue
        foreach ($k in $keys) {
            try {
                $props = Get-ItemProperty -Path $k.PSPath -ErrorAction SilentlyContinue
                $loc = [string]($props.AcadLocation)
                if (-not [string]::IsNullOrWhiteSpace($loc) -and $loc -like "*$year*") {
                    if (Test-Path (Join-Path $loc "acdbmgd.dll")) {
                        return $loc
                    }
                }
            } catch {}
        }
    }

    # Search Program Files\Autodesk across all fixed filesystem drives
    $drives = Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue
    foreach ($drv in $drives) {
        $autodeskDir = Join-Path $drv.Root "Program Files\Autodesk"
        if (-not (Test-Path $autodeskDir)) { continue }
        $candidates = Get-ChildItem $autodeskDir -Directory -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -like "*AutoCAD*$year*" }
        foreach ($dir in $candidates) {
            if (Test-Path (Join-Path $dir.FullName "acdbmgd.dll")) {
                return $dir.FullName
            }
        }
    }

    return $null
}

function Test-FileLocked($filePath) {
    if (-not (Test-Path $filePath)) { return $false }
    try {
        $stream = [System.IO.File]::Open($filePath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
        $stream.Close()
        return $false
    } catch {
        return $true
    }
}

function Register-TrustedPath($bundlePath) {
    $trustedEntry = "$bundlePath\..."
    $acadRegRoot = "HKCU:\Software\Autodesk\AutoCAD"
    if (-not (Test-Path $acadRegRoot)) { return 0 }

    $updatedProfiles = 0
    $varKeys = Get-ChildItem $acadRegRoot -Recurse -ErrorAction SilentlyContinue |
        Where-Object { $_.PSChildName -eq "Variables" -and $_.PSParentPath -like "*\Profiles\*" }

    foreach ($vk in $varKeys) {
        try {
            $props = Get-ItemProperty -Path $vk.PSPath -ErrorAction SilentlyContinue
            $current = [string]($props.TRUSTEDPATHS)
            $parts = @()
            if (-not [string]::IsNullOrWhiteSpace($current)) {
                $parts = $current -split ";" | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
            }
            if ($parts -notcontains $trustedEntry) {
                $parts += $trustedEntry
                $nextVal = ($parts -join ";")
                Set-ItemProperty -Path $vk.PSPath -Name "TRUSTEDPATHS" -Value $nextVal -ErrorAction Stop
                $updatedProfiles++
            }
        } catch {
            # ignore read-only or locked profile keys
        }
    }
    return $updatedProfiles
}

New-Item -ItemType Directory -Force -Path $ContentsDir | Out-Null

$BuiltVersions = @()
$FailedVersions = @()
$LockedVersions = @()
$ComponentsXml = @()

foreach ($t in $Targets) {
    $acadDir = Find-AcadDir $t.Year $t.DefaultDir
    if (-not $acadDir) {
        Write-Host "[SKIP] AutoCAD $($t.Year) non detecte." -ForegroundColor Yellow
        continue
    }

    $targetContentDir = Join-Path $ContentsDir $t.Year
    $targetDll = Join-Path $targetContentDir "Kjlsmartplanbridge.dll"

    if (Test-FileLocked $targetDll) {
        Write-Host "[LOCKED] AutoCAD $($t.Year) est ouvert et verrouille $targetDll. Fermez AutoCAD $($t.Year) (ou relancez avec -CloseAutoCAD)." -ForegroundColor Yellow
        $LockedVersions += $t.Year
        # Keep existing component entry in PackageContents.xml so AutoCAD keeps working
        $moduleRelPath = "./Contents/$($t.Year)/Kjlsmartplanbridge.dll"
        $ComponentsXml += @"
  <Components Description="KJL SmartPlan AutoCAD Bridge ($($t.Year))">
    <RuntimeRequirements OS="Win64" Platform="AutoCAD*" SeriesMin="$($t.SeriesMin)" SeriesMax="$($t.SeriesMax)" />
    <ComponentEntry
      AppName="Kjlsmartplan"
      Version="1.0.0"
      ModuleName="$moduleRelPath"
      AppDescription="KJL AutoCAD Native Plan Intelligence Bridge"
      LoadOnAutoCADStartup="True"
      LoadOnCommandInvocation="True">
      <Commands GroupName="KJL_SMARTPLAN_BRIDGE">
        <Command Local="STARTDASHBOARD" Global="STARTDASHBOARD" />
        <Command Local="STOPDASHBOARD" Global="STOPDASHBOARD" />
        <Command Local="SYNCDASHBOARD" Global="SYNCDASHBOARD" />
        <Command Local="DASHSAFETYMODE" Global="DASHSAFETYMODE" />
        <Command Local="DASHFILTER" Global="DASHFILTER" />
        <Command Local="SELECTZONE" Global="SELECTZONE" />
        <Command Local="SHOWZONE" Global="SHOWZONE" />
        <Command Local="EXPORTPLANJSON" Global="EXPORTPLANJSON" />
        <Command Local="EXPORTPLANJSONTO" Global="EXPORTPLANJSONTO" />
        <Command Local="EXPORTSELECTEDJSON" Global="EXPORTSELECTEDJSON" />
        <Command Local="VALIDATEDASH" Global="VALIDATEDASH" />
        <Command Local="DASHSTATUS" Global="DASHSTATUS" />
      </Commands>
    </ComponentEntry>
  </Components>
"@
        continue
    }

    if (Test-Path $targetContentDir) {
        try {
            Remove-Item -Recurse -Force $targetContentDir -ErrorAction Stop
        } catch {
            Write-Host "[LOCKED] Impossible de nettoyer $targetContentDir ($($_.Exception.Message)). Fermez AutoCAD/accoreconsole.exe ou relancez avec -CloseAutoCAD." -ForegroundColor Yellow
            $LockedVersions += $t.Year
            continue
        }
    }
    New-Item -ItemType Directory -Force -Path $targetContentDir | Out-Null

    $succeededFramework = $null
    $lastLog = ""
    foreach ($fw in $t.Frameworks) {
        Write-Host "[BUILD + DEPLOY] AutoCAD $($t.Year) ($fw) via $acadDir ..." -ForegroundColor Cyan
        $ErrorActionPreference = "Continue"
        $outLines = & dotnet build "$Csproj" -c Release -f "$fw" "-p:TargetFrameworks=$fw" "-p:AcadSdkDir=$acadDir" -o "$targetContentDir" --nologo 2>&1
        $exitCode = $LASTEXITCODE
        $ErrorActionPreference = "Stop"
        $lastLog = ($outLines | Out-String).Trim()
        if ($exitCode -eq 0) {
            $succeededFramework = $fw
            Write-Host $lastLog
            break
        }
        Write-Host "[RETRY] AutoCAD $($t.Year) avec $fw non compatible, tentative suivante..." -ForegroundColor DarkYellow
        if ($lastLog) {
            Write-Host $lastLog -ForegroundColor DarkGray
        }
    }

    if (-not $succeededFramework) {
        Write-Host "[WARN] Echec compilation pour AutoCAD $($t.Year) :" -ForegroundColor Red
        Write-Host $lastLog -ForegroundColor DarkRed
        if (Test-Path $targetContentDir) {
            Remove-Item -Recurse -Force $targetContentDir -ErrorAction SilentlyContinue
        }
        $FailedVersions += $t.Year
        continue
    }

    if ($EnableAutoStart) {
        Set-Content -Path (Join-Path $targetContentDir "autostart.flag") -Value "1" -Encoding ASCII
    }

    $BuiltVersions += "$($t.Year) ($succeededFramework)"
    $moduleRelPath = "./Contents/$($t.Year)/Kjlsmartplanbridge.dll"
    $ComponentsXml += @"
  <Components Description="KJL SmartPlan AutoCAD Bridge ($($t.Year))">
    <RuntimeRequirements OS="Win64" Platform="AutoCAD*" SeriesMin="$($t.SeriesMin)" SeriesMax="$($t.SeriesMax)" />
    <ComponentEntry
      AppName="Kjlsmartplan"
      Version="1.0.0"
      ModuleName="$moduleRelPath"
      AppDescription="KJL AutoCAD Native Plan Intelligence Bridge"
      LoadOnAutoCADStartup="True"
      LoadOnCommandInvocation="True">
      <Commands GroupName="KJL_SMARTPLAN_BRIDGE">
        <Command Local="STARTDASHBOARD" Global="STARTDASHBOARD" />
        <Command Local="STOPDASHBOARD" Global="STOPDASHBOARD" />
        <Command Local="SYNCDASHBOARD" Global="SYNCDASHBOARD" />
        <Command Local="DASHSAFETYMODE" Global="DASHSAFETYMODE" />
        <Command Local="DASHFILTER" Global="DASHFILTER" />
        <Command Local="SELECTZONE" Global="SELECTZONE" />
        <Command Local="SHOWZONE" Global="SHOWZONE" />
        <Command Local="EXPORTPLANJSON" Global="EXPORTPLANJSON" />
        <Command Local="EXPORTPLANJSONTO" Global="EXPORTPLANJSONTO" />
        <Command Local="EXPORTSELECTEDJSON" Global="EXPORTSELECTEDJSON" />
        <Command Local="VALIDATEDASH" Global="VALIDATEDASH" />
        <Command Local="DASHSTATUS" Global="DASHSTATUS" />
      </Commands>
    </ComponentEntry>
  </Components>
"@
    Write-Host "[OK] Deploye pour AutoCAD $($t.Year) ($succeededFramework) -> $targetContentDir" -ForegroundColor Green
}

if ($BuiltVersions.Count -eq 0 -and $LockedVersions.Count -eq 0) {
    Write-Host "[ERROR] Aucune version d'AutoCAD n'a pu etre compilee." -ForegroundColor Red
    exit 1
}

$PackageXml = @"
<?xml version="1.0" encoding="utf-8"?>
<ApplicationPackage
  SchemaVersion="1.0"
  AutodeskProduct="AutoCAD"
  ProductType="Application"
  Name="KJL AutoCAD Plan Intelligence Bridge"
  AppVersion="1.0.0"
  Description="Auto-loaded C# .NET Bridge connecting AutoCAD DWG directly to KJL Plan Intelligence"
  Author="KJL Plan Intelligence"
  AppNameSpace="appstore.exchange.autodesk.com"
  OnlineDocumentation="http://localhost:3000"
  ProductCode="{B7C91F42-3D58-4A6E-91E4-72F0C8D1A3B9}"
  UpgradeCode="{C4E82A19-6F20-4B73-8D51-9E3A4B7C2D11}">
  <CompanyDetails Name="KJL Tools" Url="http://localhost:3000" Email="support@kjl-tools.local" />
  <RuntimeRequirements OS="Win64" Platform="AutoCAD*" SeriesMin="R20.0" SeriesMax="R26.9" />
$($ComponentsXml -join "`n")
</ApplicationPackage>
"@

$PackageXmlPath = Join-Path $BundleDir "PackageContents.xml"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($PackageXmlPath, $PackageXml, $utf8NoBom)

$trustedProfiles = Register-TrustedPath $BundleDir

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "Deploiement automatique termine !" -ForegroundColor Green
Write-Host "Bundle installe : $BundleDir" -ForegroundColor White
Write-Host "Profils AutoCAD TRUSTEDPATHS mis a jour : $trustedProfiles" -ForegroundColor White
if (Test-Path $LegacyBundleDir) {
    Write-Host "[WARN] Ancien bundle detecte : $LegacyBundleDir (supprimez-le pour eviter tout conflit avec $BundleName)." -ForegroundColor Yellow
}
if ($BuiltVersions.Count -gt 0) {
    Write-Host "Versions mises a jour : $($BuiltVersions -join ', ')" -ForegroundColor White
}
if ($LockedVersions.Count -gt 0) {
    Write-Host "Versions verrouillees par un AutoCAD ouvert : $($LockedVersions -join ', ') (fermez AutoCAD ou lancez avec -CloseAutoCAD)" -ForegroundColor Yellow
}
if ($FailedVersions.Count -gt 0) {
    Write-Host "Versions en echec : $($FailedVersions -join ', ')" -ForegroundColor Yellow
}
Write-Host "AutoStart au demarrage AutoCAD : $(if ($EnableAutoStart) { 'OUI (demarrage auto du Bridge)' } else { 'NON (lancez STARTDASHBOARD dans AutoCAD)' })" -ForegroundColor White
Write-Host "Aucun NETLOAD manuel requis : redemarrez AutoCAD pour charger le plugin automatiquement." -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Green
