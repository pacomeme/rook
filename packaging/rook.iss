[Setup]
AppId=local.rook.chess
AppName=Rook
AppVersion={#RookVersion}
VersionInfoVersion={#RookVersion}
DefaultDirName={localappdata}\Programs\Rook
DefaultGroupName=Rook
DisableProgramGroupPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
SetupIconFile=rook.ico
UninstallDisplayIcon={app}\Rook.exe
OutputBaseFilename=Rook-windows-x64
Compression=lzma2/max
SolidCompression=yes

[Files]
Source: "payload\Rook.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "payload\VERSION.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "payload\BUILD.txt"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "payload\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "payload\THIRD-PARTY-NOTICES.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Rook"; Filename: "{app}\Rook.exe"; WorkingDir: "{app}"
