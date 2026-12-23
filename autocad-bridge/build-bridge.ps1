$ErrorActionPreference = "Stop"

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
    $candidates = Get-ChildItem "C:\Program Files\Autodesk" -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like "*AutoCAD*$year*" }
    foreach ($dir in $candidates) {
        if (Test-Path (Join-Path $dir.FullName "acdbmgd.dll")) {
            return $dir.FullName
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
        $outLines = & dotnet build $Csproj -c Release -f $fw -p:AcadSdkDir="$acadDir" -o $outDir 2>&1
        $exitCode = $LASTEXITCODE
        $ErrorActionPreference = "Stop"
        $lastLog = ($outLines | Out-String).Trim()
        if ($exitCode -eq 0) {
            $okFw = $fw
            Write-Host $lastLog
            break
        }
    }

    if (-not $okFw) {
        Write-Host "[WARN] Echec compilation pour AutoCAD $($t.Year) :" -ForegroundColor Red
        Write-Host $lastLog -ForegroundColor DarkRed
        continue
    }
    $built++
    Write-Host "[OK] DLL prete ($okFw) : $outDir\KjlAutoCadBridge.dll" -ForegroundColor Green
}

if ($built -eq 0) {
    Write-Host "Aucune installation AutoCAD (2015, 2024-2027) compilee avec succes." -ForegroundColor Red
    exit 1
}

Write-Host "`nCompilation terminee pour $built version(s) d'AutoCAD. Utilisez NETLOAD dans AutoCAD puis STARTDASHBOARD." -ForegroundColor Green
