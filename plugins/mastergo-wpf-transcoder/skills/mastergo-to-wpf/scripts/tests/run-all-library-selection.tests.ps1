#!/usr/bin/env pwsh
# 组件库选择入口：显式 -Library > 环境变量 MASTERGO_LIBRARY > 默认 laser。
# 回归重点：只设 MASTERGO_LIBRARY=dicing 且不传 -Library 时必须真的选中 dicing
# （空库 → 启动即 fail-closed），不能被默认值覆盖回 laser。

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$SkillRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$RunAll = Join-Path $SkillRoot 'scripts/entry/run-all.ps1'
$Project = Join-Path ([System.IO.Path]::GetTempPath()) ('mg-lib-select-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Project -Force | Out-Null

$previous = $env:MASTERGO_LIBRARY
try {
    # 1) 只设环境变量（dicing）：必须选中空库并在启动时失败。
    $env:MASTERGO_LIBRARY = 'dicing'
    $output = & pwsh -NoProfile -File $RunAll -ProjectRoot $Project -Target LibSelect -Mode mw-wpf -List 2>&1 | Out-String
    if ($LASTEXITCODE -eq 0) {
        throw "MASTERGO_LIBRARY=dicing 未被采用：脚本用默认 laser 通过了"
    }
    if ($output -notmatch '还没有登记组件族') {
        throw "环境变量选库失败时的提示不对：$output"
    }

    # 2) 不设环境变量、不传 -Library：默认 laser，-List 正常。
    Remove-Item Env:MASTERGO_LIBRARY -ErrorAction SilentlyContinue
    $output = & pwsh -NoProfile -File $RunAll -ProjectRoot $Project -Target LibSelect -Mode mw-wpf -List 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        throw "默认库 laser 的 -List 失败：$output"
    }

    # 3) -Library auto：-List 只回步骤契约，不在启动阶段定库（自动识别要等 capture 产出快照）。
    $output = & pwsh -NoProfile -File $RunAll -ProjectRoot $Project -Target LibSelect -Mode mw-wpf -Library auto -List 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        throw "-Library auto 的 -List 失败（它不该在启动阶段选库）：$output"
    }
}
finally {
    if ($previous) { $env:MASTERGO_LIBRARY = $previous } else { Remove-Item Env:MASTERGO_LIBRARY -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $Project -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Output 'PASS 组件库选择入口（显式 > 环境变量 > 默认）'
