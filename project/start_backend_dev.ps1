$ErrorActionPreference = "Stop"

$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $ProjectDir "backend"

Write-Host "[project] 当前目录: $ProjectDir"
Write-Host "[project] 同步 backend 依赖..."
uv sync --project $BackendDir

Write-Host "[project] 启动后端开发服务: http://0.0.0.0:10002"
uv run --project $BackendDir --directory $ProjectDir uvicorn backend.api.server:app --host 0.0.0.0 --port 10002 --reload
