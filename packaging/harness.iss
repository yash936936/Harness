[Setup]
AppName=Harness
AppVersion=0.4.0
AppId=Harness-local-agent
DefaultDirName={localappdata}\Programs\Harness
DefaultGroupName=Harness
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=Harness-Setup
Compression=lzma2
SolidCompression=yes

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Files]
Source: "..\dist\stage\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "launch.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\docs\INSTALL.md"; DestDir: "{app}"; DestName: "How to use Harness.txt"; Flags: ignoreversion

[Icons]
Name: "{group}\Harness"; Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\launch.ps1"""
Name: "{userdesktop}\Harness"; Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\launch.ps1"""; Tasks: desktopicon

Name: "{group}\How to use Harness"; Filename: "{app}\How to use Harness.txt"

[Run]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\launch.ps1"""; Description: "Open Harness"; Flags: postinstall nowait skipifsilent
