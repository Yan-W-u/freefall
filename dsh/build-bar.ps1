param([string]$OutputName='FreefallBar.Collab.exe')
$ErrorActionPreference='Stop'
$fx="$env:windir\Microsoft.NET\Framework64\v4.0.30319"
$speech=(Get-ChildItem "$env:windir\Microsoft.NET\assembly\GAC_MSIL\System.Speech" -Filter System.Speech.dll -Recurse | Select-Object -First 1).FullName
# Embed the same Freefall mark used by icon.svg and the floating bar.
& "$fx\csc.exe" /nologo /target:winexe /codepage:65001 /optimize+ /win32icon:"$PSScriptRoot\freefall.ico" /out:"$PSScriptRoot\$OutputName" /r:"$fx\WPF\PresentationFramework.dll" /r:"$fx\WPF\PresentationCore.dll" /r:"$fx\WPF\WindowsBase.dll" /r:System.Xaml.dll /r:System.Web.Extensions.dll /r:"$speech" "$PSScriptRoot\Bar.cs" "$PSScriptRoot\LiveAction.cs" "$PSScriptRoot\Overlay.cs"
if ($LASTEXITCODE) {throw 'FreefallBar build failed'}

