$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}

$DotnetCmd = Get-Command dotnet -ErrorAction SilentlyContinue
if (-not $DotnetCmd) {
    Write-Host "[ERROR] Le SDK .NET (commande 'dotnet') est introuvable dans PATH." -ForegroundColor Red
    Write-Host "Installez le .NET 8 SDK depuis https://dotnet.microsoft.com/download puis redemarrez votre terminal." -ForegroundColor Yellow
    exit 1
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Csproj = Join-Path $ScriptDir "src\KjlAutoCadBridge.csproj"
$DistRoot = Join-Path $ScriptDir "dist"

$Targets = @(
    @{ Year = "2015"; Frameworks = @("net48");                                               DefaultDir = "C:\Program Files\Autodesk\AutoCAD 2015" },
    @{ Year = "2024"; Frameworks = @("net48");                                               DefaultDir = "C:\Program Files\Autodesk\AutoCAD 2024" },
    @{ Year = "2025"; Frameworks = @("net8.0-windows");                                      DefaultDir = "C:\Program Files\Autodesk\AutoCAD 2025" },
    @{ Year = "2026"; Frameworks = @("net8.0-windows");                                      DefaultDir = "C:\Program Files\Autodesk\AutoCAD 2026" },
    @{ Year = "2027"; Frameworks = @("net10.0-windows", "net9.0-windows", "net8.0-windows"); DefaultDir = "C:\Program Files\Autodesk\AutoCAD 2027" }
)

function Find-AcadDir($year, $defaultDir) {
    if (Test-Path (Join-Path $defaultDir "acdbmgd.dll")) {
        return $defaultDir
    }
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

$built = 0
foreach ($t in $Targets) {
    $acadDir = Find-AcadDir $t.Year $t.DefaultDir
    if (-not $acadDir) {
        Write-Host "[SKIP] AutoCAD $($t.Year) non detecte." -ForegroundColor Yellow
        continue
    }

    $outDir = Join-Path $DistRoot "AutoCAD-$($t.Year)"
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null

    $okFw = $null
    $lastLog = ""
    foreach ($fw in $t.Frameworks) {
        Write-Host "[BUILD] AutoCAD $($t.Year) ($fw) via $acadDir ..." -ForegroundColor Cyan
        $ErrorActionPreference = "Continue"
        $outLines = & dotnet build "$Csproj" -c Release -f "$fw" "-p:TargetFrameworks=$fw" "-p:AcadSdkDir=$acadDir" -o "$outDir" --nologo 2>&1
        $exitCode = $LASTEXITCODE
        $ErrorActionPreference = "Stop"
        $lastLog = ($outLines | Out-String).Trim()
        if ($exitCode -eq 0) {
            $okFw = $fw
            Write-Host $lastLog
            break
        }
        if ($lastLog) {
            Write-Host $lastLog -ForegroundColor DarkGray
        }
    }

    if (-not $okFw) {
        Write-Host "[WARN] Echec compilation pour AutoCAD $($t.Year) :" -ForegroundColor Red
        Write-Host $lastLog -ForegroundColor DarkRed
        continue
    }
    $built++
    Write-Host "[OK] DLL prete ($okFw) : $outDir\Kjlsmartplanbridge.dll" -ForegroundColor Green
}

if ($built -eq 0) {
    Write-Host "Aucune installation AutoCAD (2015, 2024-2027) compilee avec succes." -ForegroundColor Red
    exit 1
}

Write-Host "`nCompilation terminee pour $built version(s) d'AutoCAD. Utilisez NETLOAD dans AutoCAD puis STARTDASHBOARD." -ForegroundColor Green
