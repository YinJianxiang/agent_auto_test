param([ValidateSet('dsh', 'workspace')][string]$Format = 'dsh')
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '../..')
try {
    if ($Format -eq 'dsh') {
        & node scripts/distribution/build-plugin.cjs
        if ($LASTEXITCODE -ne 0) { throw 'DSH plugin build failed' }
        return
    }
    $buildJson = & node scripts/distribution/build.cjs
    if ($LASTEXITCODE -ne 0) { throw 'Release build failed' }
    $release = ($buildJson -join "`n") | ConvertFrom-Json
    $archive = "$($release.directory).zip"
    # Compress-Archive silently drops hidden files (notably .env.example on Unix).
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory($release.directory, $archive, [IO.Compression.CompressionLevel]::Optimal, $true)
    $digest = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
    Set-Content -LiteralPath "$archive.sha256" -Value "$digest  $([IO.Path]::GetFileName($archive))" -Encoding ascii
    [pscustomobject]@{ directory = $release.directory; archive = $archive; sha256 = $digest } | ConvertTo-Json
} finally { Pop-Location }
