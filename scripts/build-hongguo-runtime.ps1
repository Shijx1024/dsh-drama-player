param(
  [string]$JdkHome = $env:JAVA_HOME
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).Path
if (-not $JdkHome) {
  throw 'Set JAVA_HOME to a Windows x64 JDK 17 directory or pass -JdkHome.'
}

$jdk = (Resolve-Path -LiteralPath $JdkHome).Path
$javac = Join-Path $jdk 'bin\javac.exe'
$jar = Join-Path $jdk 'bin\jar.exe'
$jdeps = Join-Path $jdk 'bin\jdeps.exe'
$jlink = Join-Path $jdk 'bin\jlink.exe'
$jmods = Join-Path $jdk 'jmods'
$sign = Join-Path $root 'runtime\hongguo-sign\sign'
$unidbg = Join-Path $sign 'unidbg-sign.jar'
$source = Join-Path $root 'ref\hongguo-desktop\native\sign\src'
$staging = Join-Path $root ('work\hongguo-runtime-' + [Guid]::NewGuid().ToString('N'))
$classes = Join-Path $staging 'classes'
$signer = Join-Path $staging 'domestic-sign.jar'
$jre = Join-Path $staging 'jre'
$target = Join-Path $root 'runtime\windows-x64\jre'

foreach ($required in @($javac, $jar, $jdeps, $jlink, $jmods, $unidbg, $source)) {
  if (-not (Test-Path -LiteralPath $required)) { throw "Missing runtime input: $required" }
}

New-Item -ItemType Directory -Path $classes -Force | Out-Null
try {
  $javaFiles = @(Get-ChildItem -LiteralPath $source -Recurse -File -Filter '*.java' | ForEach-Object FullName)
  & $javac -encoding UTF-8 -source 8 -target 8 -cp $unidbg -d $classes @javaFiles
  if ($LASTEXITCODE -ne 0) { throw 'javac failed for the domestic signing source' }
  & $jar --create --file $signer -C $classes .
  if ($LASTEXITCODE -ne 0) { throw 'Could not build domestic-sign.jar' }

  $moduleOutput = & $jdeps --print-module-deps --ignore-missing-deps --multi-release 17 $signer $unidbg
  if ($LASTEXITCODE -ne 0) { throw 'jdeps failed for the signing jars' }
  $modules = ($moduleOutput | Select-Object -Last 1).Trim()
  if (-not $modules) { throw 'jdeps returned no Java modules' }
  & $jlink --module-path $jmods --add-modules $modules --output $jre --strip-debug --no-header-files --no-man-pages --compress=2
  if ($LASTEXITCODE -ne 0) { throw 'jlink failed to build the Hongguo runtime' }
  if (Test-Path -LiteralPath (Join-Path $jdk 'NOTICE')) {
    Copy-Item -LiteralPath (Join-Path $jdk 'NOTICE') -Destination $jre
  }

  Copy-Item -LiteralPath $signer -Destination (Join-Path $sign 'domestic-sign.jar') -Force
  if (Test-Path -LiteralPath $target) {
    $resolvedTarget = (Resolve-Path -LiteralPath $target).Path
    if ($resolvedTarget -ne $target) { throw 'Unexpected JRE destination' }
    Remove-Item -LiteralPath $resolvedTarget -Recurse -Force
  }
  $resolvedJre = (Resolve-Path -LiteralPath $jre).Path
  if ($resolvedJre -ne $jre) { throw 'Unexpected staged JRE location' }
  New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
  Move-Item -LiteralPath $resolvedJre -Destination $target
  $bytes = (Get-ChildItem -LiteralPath $target -Recurse -File | Measure-Object Length -Sum).Sum
  Write-Host "Hongguo runtime modules: $modules"
  Write-Host "Hongguo bundled JRE bytes: $bytes"
} finally {
  $resolvedStaging = (Resolve-Path -LiteralPath $staging).Path
  if ($resolvedStaging -eq $staging) { Remove-Item -LiteralPath $resolvedStaging -Recurse -Force }
}
