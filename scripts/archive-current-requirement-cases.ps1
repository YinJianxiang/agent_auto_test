$ErrorActionPreference = 'Stop'
$manifestPath = Join-Path (Get-Location) '.test-workbench/agent-session/93NwLYZXWyb4R6ZO/rebuild-all-20261021/archive-manifest.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$scopeRoot = [System.IO.Path]::GetFullPath($manifest.scope).TrimEnd('\') + '\'
$archiveRoot = [System.IO.Path]::GetFullPath($manifest.archive).TrimEnd('\') + '\'
$workspaceRoot = [System.IO.Path]::GetFullPath((Get-Location).Path).TrimEnd('\') + '\'
if (-not $scopeRoot.StartsWith($workspaceRoot) -or -not $archiveRoot.StartsWith($workspaceRoot)) { throw 'Paths outside workspace' }
foreach ($entry in $manifest.files) {
    $sourceFile = [System.IO.Path]::GetFullPath($entry.file)
    $archiveFile = [System.IO.Path]::GetFullPath((Join-Path $archiveRoot $entry.relative))
    if (-not $sourceFile.StartsWith($scopeRoot) -or -not $archiveFile.StartsWith($archiveRoot)) { throw 'Invalid scoped file' }
    if ((Get-FileHash -LiteralPath $sourceFile -Algorithm SHA256).Hash.ToLower() -ne $entry.sha256) { throw 'Source changed' }
    New-Item -ItemType Directory -Path ([System.IO.Path]::GetDirectoryName($archiveFile)) -Force | Out-Null
    Copy-Item -LiteralPath $sourceFile -Destination $archiveFile
    if ((Get-FileHash -LiteralPath $archiveFile -Algorithm SHA256).Hash.ToLower() -ne $entry.sha256) { throw 'Archive mismatch' }
}
foreach ($entry in $manifest.files) {
    $sourceFile = [System.IO.Path]::GetFullPath($entry.file)
    if (-not $sourceFile.StartsWith($scopeRoot)) { throw 'Invalid delete path' }
    Remove-Item -LiteralPath $sourceFile
}
Write-Output "Archived and removed $($manifest.files.Count) old generated case files; business records and reports retained."
