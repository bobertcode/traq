# Release traq: bump the version, update the cache numbers, commit and push.
#
#   .\release                    commit everything as the next version, e.g. v0.00.010
#   .\release "Added binders"    same, with a note (shown in the commit details)
#   .\release -DryRun            only show what would happen
#
# The version is the commit message's first line, which the Profile page shows.
# data/changelog.json (Version history in Settings) gets the new version too:
# write the changes into its "unreleased" entry at the top beforehand, or pass
# them as the note ("Added binders; Faster search" = two changes).

param(
  [string]$Note = "",
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot) # the repo folder

function Fail($message) {
  Write-Host $message -ForegroundColor Red
  exit 1
}

# ---------- Anything to release? ----------

$changes = git status --porcelain
if (-not $changes) { Fail "Nothing to release: there are no changes." }

# ---------- Next version ----------
# Newest commit named like v1.23.456 -> add 1 to the last number, keep the zeros

$last = git log --format=%s | Where-Object { $_ -match '^v\d+\.\d+\.\d+$' } | Select-Object -First 1
if (-not $last) { $last = "v0.00.000" }

$null = $last -match '^v(\d+)\.(\d+)\.(\d+)$'
$major = $Matches[1]
$minor = $Matches[2]
$patch = $Matches[3]
$nextPatch = ([int]$patch + 1).ToString().PadLeft($patch.Length, "0")
$version = "v$major.$minor.$nextPatch"

Write-Host "Last version: $last"
Write-Host "New version:  $version" -ForegroundColor Green
Write-Host ""
Write-Host "Changes:"
$changes | ForEach-Object { Write-Host "  $_" }
Write-Host ""

if ($DryRun) {
  Write-Host "Dry run: nothing was changed."
  exit 0
}

# ---------- Cache numbers (?v=) in index.html ----------
# So phones download the new style.css / app.js instead of a cached copy

$indexPath = Join-Path (Get-Location) "index.html"
$html = [IO.File]::ReadAllText($indexPath)
$cacheVersion = $version.Substring(1)
$updated = [regex]::Replace($html, '(\.(?:css|js))\?v=[^"'']*', "`$1?v=$cacheVersion")

if ($updated -ne $html) {
  [IO.File]::WriteAllText($indexPath, $updated, (New-Object Text.UTF8Encoding($false)))
  Write-Host "Cache numbers in index.html set to ?v=$cacheVersion"
}

# ---------- Version history (data/changelog.json, shown in Settings) ----------
# An "unreleased" entry at the top gets this version number and today's date
# (its changes become the note when none is given). Otherwise the note
# becomes a new entry, one change per ";"-separated part.
# The file is edited as text so its layout stays as it is.

$changelogPath = Join-Path (Get-Location) "data\changelog.json"
$today = Get-Date -Format "yyyy-MM-dd"

if (Test-Path $changelogPath) {
  $changelog = [IO.File]::ReadAllText($changelogPath)
  # ForEach-Object unrolls the list (Windows PowerShell passes it on as one item)
  $entries = @(ConvertFrom-Json $changelog | ForEach-Object { $_ })
  $noteChanges = @($Note -split ';' | ForEach-Object { $_.Trim() } | Where-Object { $_ })

  if ($entries.Count -and $entries[0].version -eq "unreleased") {
    # Its date may be empty or already filled in
    $changelog = ([regex]'"version":\s*"unreleased"(,\s*"date":\s*"[^"]*")?').Replace(
      $changelog,
      "`"version`": `"$version`",`n    `"date`": `"$today`"",
      1
    )
    if (-not $Note) { $Note = (@($entries[0].changes) -join "; ") }
  } else {
    $quoted = $noteChanges | ForEach-Object { "      " + (ConvertTo-Json -InputObject ([string]$_)) }
    $changesJson = if ($quoted) { "[`n" + ($quoted -join ",`n") + "`n    ]" } else { "[]" }
    $entry = "  {`n    `"version`": `"$version`",`n    `"date`": `"$today`",`n    `"changes`": $changesJson`n  }"
    $changelog = if ($entries.Count) {
      ([regex]'^\s*\[\s*').Replace($changelog, "[`n$entry,`n  ", 1)
    } else {
      "[`n$entry`n]`n"
    }
  }

  [IO.File]::WriteAllText($changelogPath, $changelog, (New-Object Text.UTF8Encoding($false)))
  Write-Host "Version history: $version added to data/changelog.json"
}

# ---------- Commit and push ----------

git add -A
if ($LASTEXITCODE -ne 0) { Fail "git add failed." }

if ($Note) {
  git commit -m $version -m $Note
} else {
  git commit -m $version
}
if ($LASTEXITCODE -ne 0) { Fail "git commit failed." }

git push
if ($LASTEXITCODE -ne 0) { Fail "Committed $version, but the push failed. Run 'git push' to try again." }

Write-Host ""
Write-Host "Released $version" -ForegroundColor Green
