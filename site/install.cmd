@echo off
setlocal DisableDelayedExpansion
rem Download the matching PowerShell installer and check its exact bytes before execution.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $data=(New-Object Net.WebClient).DownloadData('https://relavium.ai/install.ps1'); $hash=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($data)).Replace('-',''); if ($hash -ne '059ea5f2c5459131e41f07862bc44b9640084ee3fc3072a3624f993e6d83148f') { throw 'Installer changed. Download install.cmd again from https://relavium.ai/' }; & ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString($data)))"
exit /b %errorlevel%
