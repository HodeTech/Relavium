@echo off
setlocal DisableDelayedExpansion
rem Download the matching PowerShell installer and check its exact bytes before execution.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $data=(New-Object Net.WebClient).DownloadData('https://relavium.ai/install.ps1'); $hash=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($data)).Replace('-',''); if ($hash -ne '1c99f09d61954329d3ee65b900d5ffd23ecf478e95263420302db13d0772d229') { throw 'Installer changed. Download install.cmd again from https://relavium.ai/' }; & ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString($data)))"
exit /b %errorlevel%
