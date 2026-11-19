' Prompt First Aid - double click to open (ASCII only on purpose)
Option Explicit

Dim shell, fso, base, nodeExe

Set fso = CreateObject("Scripting.FileSystemObject")
base = fso.GetParentFolderName(WScript.ScriptFullName)
nodeExe = base & "\nodejs\node.exe"

If Not fso.FileExists(nodeExe) Then
  MsgBox "Node runtime not found:" & vbCrLf & nodeExe, 16, "Prompt First Aid"
  WScript.Quit 1
End If

Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = base
shell.Run """" & nodeExe & """ """ & base & "\open.js""", 0, False
