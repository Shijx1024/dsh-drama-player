param(
  [Parameter(Mandatory = $true)] [string]$Archive
)

$ErrorActionPreference = 'Stop'
$zipPath = (Resolve-Path -LiteralPath $Archive).Path
# hongguo-desktop v1.4.0 runtime-manifest.json
$expected = '4f735e7ea01a84646c0e02db37c8f60d8e2da62d9ec99e622fc5395ac5c78b4c'
if ((Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash -ne $expected) {
  throw 'The hongguo-desktop v1.4.0 runtime archive failed SHA-256 verification.'
}

$files = @(
  'sign/unidbg-sign.jar',
  'capture/domestic/libmetasec_ml.so',
  'capture/domestic/libc++_shared.so',
  'capture/domestic/sdk-metadata.bin'
)
$target = Join-Path (Split-Path -Parent $PSScriptRoot) 'runtime\hongguo-sign'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($zipPath)
try {
  $entries = foreach ($name in $files) {
    $entry = $zip.GetEntry($name)
    if (-not $entry) { $entry = $zip.GetEntry("runtime/$name") }
    if (-not $entry -or $entry.Length -eq 0) { throw "Missing signing asset: $name" }
    $entry
  }
  for ($index = 0; $index -lt $files.Count; $index++) {
    $destination = Join-Path $target $files[$index]
    if ((Test-Path -LiteralPath $destination -PathType Leaf) -and (Get-Item -LiteralPath $destination).Length -eq $entries[$index].Length) {
      $stream = $entries[$index].Open()
      try { $entryHash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash } finally { $stream.Dispose() }
      if ((Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash -eq $entryHash) { continue }
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entries[$index], $destination, $true)
  }
} finally {
  $zip.Dispose()
}
