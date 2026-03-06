$ErrorActionPreference = "Stop"

$BackendDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectDir = Split-Path -Parent $BackendDir

Write-Host "[backend] 使用 uv 同步依赖（环境位于 backend/.venv）..."
uv sync --project $BackendDir

Write-Host "[backend] 启动开发服务: http://0.0.0.0:10002"
uv run --project $BackendDir --directory $ProjectDir uvicorn backend.api.server:app --host 0.0.0.0 --port 10002 --reload
