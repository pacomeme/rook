# Enter the x64 MSVC environment for Blood, editbin and Inno Setup.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$vsPath = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vsPath) {
    throw 'No Visual Studio installation with the x64 C++ build tools was found.'
}
Import-Module (Join-Path $vsPath 'Common7\Tools\Microsoft.VisualStudio.DevShell.dll')
Enter-VsDevShell -VsInstallPath $vsPath -Arch amd64 -HostArch amd64 -SkipAutomaticLocation
Get-Command editbin.exe | Out-Null
if (-not $env:WindowsSDKVersion) {
    throw 'Visual Studio did not select a Windows SDK.'
}
Write-Host "Selected Windows SDK $env:WindowsSDKVersion"

$blood = Join-Path $env:RUNNER_TEMP 'blood'
$timer = [System.Diagnostics.Stopwatch]::StartNew()
python ci/install-blood.py $blood
Write-Host ("Blood installation: {0:N1}s" -f $timer.Elapsed.TotalSeconds)
$llvm = Join-Path $env:ProgramFiles 'LLVM\bin'
$env:PATH = "$(Join-Path $blood 'bin');$llvm;$env:PATH"
$env:BLOOD_STD_STORE = Join-Path $blood 'share\blood\std-store'
$env:BLOOD_CC = Join-Path $llvm 'clang.exe'
$env:BLOOD_GIT = (Get-Command git.exe).Source
& $env:BLOOD_CC --version
& (Join-Path $llvm 'lld-link.exe') --version
blood --version
$timer.Restart()
python packaging/build.py
Write-Host ("Windows build and packaging: {0:N1}s" -f $timer.Elapsed.TotalSeconds)

# Run the generated installer and check that it deploys the verified ZIP's executable.
$timer.Restart()
$unpacked = Join-Path $env:RUNNER_TEMP 'rook-unpacked'
$installed = Join-Path $env:RUNNER_TEMP 'rook-installed'
Expand-Archive -LiteralPath 'build/dist/Rook-windows-x64.zip' -DestinationPath $unpacked
$installer = (Resolve-Path 'build/dist/Rook-windows-x64.exe').Path
$result = Start-Process -FilePath $installer -Wait -PassThru -ArgumentList @(
    '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/NOICONS', "/DIR=`"$installed`""
)
if ($result.ExitCode -ne 0) {
    throw "Rook installer failed with exit code $($result.ExitCode)."
}
$portable = (Get-FileHash -LiteralPath (Join-Path $unpacked 'Rook\Rook.exe')).Hash
$actual = (Get-FileHash -LiteralPath (Join-Path $installed 'Rook.exe')).Hash
if ($actual -ne $portable) {
    throw "Installed Rook.exe has SHA-256 $actual; the portable Rook.exe has SHA-256 $portable."
}
if ($env:GITHUB_SHA) {
    $build = Get-Content -Raw -LiteralPath (Join-Path $installed 'BUILD.txt')
    if ($build.Trim() -ne (Get-Content -Raw -LiteralPath (Join-Path $unpacked 'Rook\BUILD.txt')).Trim() -or
        -not $build.Trim().EndsWith(" $env:GITHUB_SHA")) {
        throw 'Installed build identity differs from the verified commit.'
    }
}
Write-Host ("Installed payload check: {0:N1}s" -f $timer.Elapsed.TotalSeconds)
