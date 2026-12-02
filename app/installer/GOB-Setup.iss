; GOB 2.x Windows installer. Inno Setup with the SAME AppId as GOB 1.x so
; 1.2.4's updater (which runs GOB.exe /VERYSILENT /SUPPRESSMSGBOXES
; /NORESTART /GOBWAITPID=<pid>) upgrades the existing install in place:
; same folder, same Start-menu entry, one uninstaller. Build plan 5.4.
#ifndef AppVersion
  #define AppVersion "2.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist\win-unpacked"
#endif
[Setup]
AppId={{C46118B1-B164-42ED-8CA7-687DC2ED8B75}
AppName=GOB
AppVersion={#AppVersion}
AppVerName=GOB {#AppVersion}
AppPublisher=GOB
AppPublisherURL=https://github.com/motionsamm-lgtm/dropbox-downloader
VersionInfoVersion={#AppVersion}.0
DefaultDirName={localappdata}\Programs\GOB
DefaultGroupName=GOB
DisableProgramGroupPage=yes
DisableDirPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=GOB-Setup
SetupIconFile=..\resources\icons\GOB.ico
UninstallDisplayIcon={app}\GOB.exe
UninstallDisplayName=GOB
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
AppMutex=Local\DropboxDownloaderHistoryWindow,Local\DropboxDownloaderBackgroundTransfer
CloseApplications=force
RestartApplications=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[InstallDelete]
; GOB 1.x program files that 2.0 replaces. Only files inside the program
; folder; user data (%LOCALAPPDATA%\DropboxDownloader, %LOCALAPPDATA%\GOB)
; and downloads are never touched.
Type: files; Name: "{app}\*.ps1"
Type: files; Name: "{app}\aria2c.exe"
Type: files; Name: "{app}\README.txt"
Type: files; Name: "{app}\GOB.ico"
Type: files; Name: "{app}\GOB.png"
Type: files; Name: "{app}\Known-Issues.txt"
; Stale files from an older 2.x build.
Type: filesandordirs; Name: "{app}\resources"
Type: filesandordirs; Name: "{app}\locales"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\GOB"; Filename: "{app}\GOB.exe"; IconFilename: "{app}\GOB.exe"; AppUserModelID: "GOB.GrabOurBytes"

[Run]
; Runs after interactive installs and after silent updates (1.2.4 and 2.x
; updaters), so GOB reopens by itself.
Filename: "{app}\GOB.exe"; Description: "Open GOB"; Flags: nowait postinstall

[Code]
function OpenProcess(Access: LongWord; Inherit: Boolean; PID: LongWord): THandle;
  external 'OpenProcess@kernel32.dll stdcall';
function WaitForSingleObject(Handle: THandle; Milliseconds: LongWord): LongWord;
  external 'WaitForSingleObject@kernel32.dll stdcall';
function CloseHandle(Handle: THandle): Boolean;
  external 'CloseHandle@kernel32.dll stdcall';
function InitializeSetup(): Boolean;
var
  PID: Integer;
  ProcessHandle: THandle;
begin
  Result := True;
  PID := StrToIntDef(ExpandConstant('{param:GOBWAITPID|0}'), 0);
  if PID > 0 then begin
    ProcessHandle := OpenProcess($00100000, False, PID);
    if ProcessHandle <> 0 then begin
      WaitForSingleObject(ProcessHandle, 60000);
      CloseHandle(ProcessHandle);
    end;
  end;
end;
