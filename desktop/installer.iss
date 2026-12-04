#define AppName "QuillLatch"
#define AppExe "QuillLatch.exe"

[Setup]
AppId=MarkdownToWord.AbdelhaiBenmoussa
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=Abdelhai Benmoussa
VersionInfoVersion={#AppVersion}
AppMutex=Local\MarkdownToWord.AbdelhaiBenmoussa
DefaultDirName={localappdata}\Programs\{#AppName}
DefaultGroupName={#AppName}
UsePreviousGroup=no
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\{#AppExe}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
MinVersion=10.0.19045
CloseApplications=no
SetupIconFile=app.ico
WizardStyle=modern
OutputDir={#OutputDirectory}
OutputBaseFilename=QuillLatch-Setup-{#AppVersion}-win-x64
Compression=lzma2/fast
SolidCompression=yes

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Files]
Source: "{#PublishDirectory}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#WebViewInstaller}"; DestName: "WebView2RuntimeSetup.exe"; Flags: dontcopy nocompression

[InstallDelete]
Type: files; Name: "{app}\Markdown to Word.exe"
Type: files; Name: "{app}\Markdown to Word.dll"
Type: files; Name: "{app}\Markdown to Word.deps.json"
Type: files; Name: "{app}\Markdown to Word.runtimeconfig.json"
Type: files; Name: "{userprograms}\Markdown to Word\Markdown to Word.lnk"
Type: dirifempty; Name: "{userprograms}\Markdown to Word"
Type: files; Name: "{userdesktop}\Markdown to Word.lnk"

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{userdesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "Open {#AppName}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}\app\__pycache__"

[Code]
const
  WebViewClient = 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

function HasRuntimeIn(Root: Integer): Boolean;
var
  Version: String;
begin
  Result := RegQueryStringValue(Root, WebViewClient, 'pv', Version) and
    (Version <> '') and (Version <> '0.0.0.0');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ExitCode: Integer;
begin
  Result := '';
  if HasRuntimeIn(HKCU) or HasRuntimeIn(HKLM32) or HasRuntimeIn(HKLM64) then
  begin
    Log('Microsoft Edge WebView2 Runtime is already installed.');
    Exit;
  end;

  Log('Installing Microsoft Edge WebView2 Runtime from the bundled offline installer.');
  ExtractTemporaryFile('WebView2RuntimeSetup.exe');
  if not Exec(ExpandConstant('{tmp}\WebView2RuntimeSetup.exe'), '/silent /install', '', SW_HIDE,
      ewWaitUntilTerminated, ExitCode) then
    Result := 'Windows could not start the bundled Microsoft Edge WebView2 Runtime setup. Error ' + IntToStr(ExitCode) + '.'
  else if HasRuntimeIn(HKCU) or HasRuntimeIn(HKLM32) or HasRuntimeIn(HKLM64) then
    NeedsRestart := ExitCode = 3010
  else
    Result := 'The bundled Microsoft Edge WebView2 Runtime could not be installed. Error ' + IntToStr(ExitCode) + '.';
end;
