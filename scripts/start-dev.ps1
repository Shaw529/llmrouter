# 开发环境一键启动：gateway(8080) + admin(8081) + mock(9999) + web(5173)
# 用法：powershell -ExecutionPolicy Bypass -File scripts/start-dev.ps1

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root ".runtime"
New-Item -ItemType Directory -Path $logDir -Force | Out-Null

$pidFile = Join-Path $logDir "pids.txt"
if (Test-Path $pidFile) {
    Write-Host "清理旧进程..."
    Get-Content $pidFile | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
}

function Start-Svc([string]$name, [string]$workdir, [string]$cmd, [string]$args) {
    $out = Join-Path $logDir "$name.out.log"
    $err = Join-Path $logDir "$name.err.log"
    $p = Start-Process -FilePath $cmd -ArgumentList $args -WorkingDirectory $workdir -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
    Write-Host "$name started, pid=$($p.Id)"
    return $p.Id
}

function Wait-Port([int]$port, [int]$timeoutSec = 30) {
    $elapsed = 0
    while ($elapsed -lt $timeoutSec) {
        $t = Test-NetConnection -ComputerName 127.0.0.1 -Port $port -WarningAction SilentlyContinue
        if ($t.TcpTestSucceeded) { Write-Host "  port $port ready"; return $true }
        Start-Sleep -Seconds 1
        $elapsed++
    }
    Write-Warning "port $port not ready in ${timeoutSec}s (see .runtime\$name.err.log)"
    return $false
}

$pids = @()
$pids += Start-Svc "gateway" (Join-Path $root "packages\gateway") "node" "dist/server.js"
Wait-Port 8080
$pids += Start-Svc "admin" (Join-Path $root "packages\admin") "node" "dist/server.js"
Wait-Port 8081
$pids += Start-Svc "mock" (Join-Path $root "packages\gateway") "cmd.exe" "/c pnpm exec tsx scripts/mock-backend.ts"
Wait-Port 9999
$pids += Start-Svc "web" (Join-Path $root "packages\web") "cmd.exe" "/c pnpm dev"
Wait-Port 5173

$pids | Set-Content $pidFile
Write-Host "全部进程已启动，PID 写入 $pidFile"
