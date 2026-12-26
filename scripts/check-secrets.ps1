$ErrorActionPreference = 'Stop'
# Check names in the current index and every reachable commit; never print file contents.
$tracked = @(git ls-files)
$forbidden = '(^|/)(config\.bzg|\.env(?:\..*)?)$|(^|/)cert/|\.(pem|key|pfx|p12)$|\.(db|sqlite)(-.*)?$'
$bad = @($tracked | Where-Object { $_ -match $forbidden })
if ($bad.Count) { throw ('Sensitive paths are tracked: ' + ($bad -join ', ')) }
$history = @(git rev-list --all)
foreach ($commit in $history) {
  $paths = @(git ls-tree -r --name-only $commit)
  if (@($paths | Where-Object { $_ -match $forbidden }).Count) {
    throw "Sensitive path found in history at $commit. Rotate credentials and clean history before publishing."
  }
}
git check-ignore config.bzg cert/key.pem | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Expected secrets are not ignored.' }
Write-Output 'PASS: sensitive paths ignored and absent from the index and reachable history.'
Write-Output 'This checks filenames. Also use a content secret scanner before pushing.'
