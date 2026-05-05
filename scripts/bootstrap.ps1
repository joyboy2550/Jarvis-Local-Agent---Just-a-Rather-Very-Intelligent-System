$ErrorActionPreference = "Stop"

$venvPython = Join-Path $PSScriptRoot "..\.venv\Scripts\python.exe"

if (-not (Test-Path $venvPython)) {
  & "C:\Users\Think\miniconda3\envs\el\python.exe" -m venv .venv --system-site-packages --without-pip
}

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
}

& $venvPython -m pip install -r requirements.txt
npm.cmd install
