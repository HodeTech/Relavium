@echo off
setlocal DisableDelayedExpansion
rem Download the matching PowerShell installer and check its exact bytes before execution.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $data=(New-Object Net.WebClient).DownloadData('https://relavium.ai/install.ps1'); $hash=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($data)).Replace('-',''); if ($hash -ne '1cbe1da63b0d57235a9ba74da8ea64e54423e9438709d0a2f6d682f9f8e1a3e2') { throw 'Installer changed. Download install.cmd again from https://relavium.ai/' }; & ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString($data)))"
exit /b %errorlevel%
