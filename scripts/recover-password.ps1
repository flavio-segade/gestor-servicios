$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
$runtimeNode = 'C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1204-861-0_26.1204.861.0_x64__3k8sg7r9htsxt/dependencies/node/bin/node.exe'
$nodeExecutable = if (Test-Path -LiteralPath $runtimeNode) { $runtimeNode } else { (Get-Command node).Source }
$majorVersion = [int]((& $nodeExecutable --version).TrimStart('v').Split('.')[0])
if ($majorVersion -lt 24) { throw 'Se requiere Node.js 24 o posterior.' }
Push-Location $projectDirectory
try { & $nodeExecutable --experimental-strip-types scripts/recover-account.mjs }
finally { Pop-Location }
