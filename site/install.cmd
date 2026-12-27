@echo off
setlocal DisableDelayedExpansion
rem Download the matching PowerShell installer and check its exact bytes before execution.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $data=(New-Object Net.WebClient).DownloadData('https://relavium.ai/install.ps1'); $hash=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($data)).Replace('-',''); if ($hash -ne '476dfc360886271e3f1a7368272ae41a318401cb8aa85670a85f159513d827f5') { throw 'Installer changed. Download install.cmd again from https://relavium.ai/' }; & ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString($data)))"
exit /b %errorlevel%
