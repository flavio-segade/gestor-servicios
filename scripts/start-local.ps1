$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
$runtimeNode = 'C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1204-861-0_26.1204.861.0_x64__3k8sg7r9htsxt/dependencies/node/bin/node.exe'
$nodeExecutable = if (Test-Path -LiteralPath $runtimeNode) { $runtimeNode } else { (Get-Command node).Source }
$majorVersion = [int]((& $nodeExecutable --version).TrimStart('v').Split('.')[0])
if ($majorVersion -lt 24) { throw 'Se requiere Node.js 24 o posterior.' }
Push-Location $projectDirectory
try {
    & $nodeExecutable node_modules/typescript/bin/tsc --noEmit
    if ($LASTEXITCODE -ne 0) { throw 'Falló la verificación de TypeScript.' }
    & $nodeExecutable node_modules/vite/bin/vite.js build
    if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación de la interfaz.' }
    & $nodeExecutable --experimental-strip-types apps/api/src/server.ts
} finally {
    Pop-Location
}
