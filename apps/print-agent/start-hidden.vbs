' Starts the print agent in the background (no console window).
' Put a shortcut to this file in the Startup folder (Win + R, type shell:startup).
Set fso = CreateObject("Scripting.FileSystemObject")
folder = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run "cmd /c cd /d """ & folder & """ && node server.js >> agent.log 2>&1", 0, False
