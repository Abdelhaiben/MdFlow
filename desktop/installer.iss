#define AppName "MdFlow"
#define AppExe "MdFlow.exe"

[Setup]
AppId=MarkdownToWord.AbdelhaiBenmoussa
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=Abdelhai Benmoussa
VersionInfoVersion={#AppVersion}
AppMutex=Local\MarkdownToWord.AbdelhaiBenmoussa
DefaultDirName={localappdata}\Programs\{#AppName}
UsePreviousAppDir=yes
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
OutputBaseFilename={#InstallerName}
#ifdef CompactSetup
Compression=lzma2/max
#else
Compression=lzma2/fast
#endif
SolidCompression=yes

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Files]
Source: "{#PublishDirectory}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#WebViewInstaller}"; DestName: "WebView2RuntimeSetup.exe"; Flags: dontcopy nocompression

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
#ifdef CompactSetup
  RuntimeAction = 'Downloading and installing Microsoft Edge WebView2 Runtime.';
  RuntimeSource = 'the Microsoft Evergreen Bootstrapper';
  RuntimeRecovery = 'Connect to the internet and run Compact setup again, or use Full offline setup from the MdFlow release page.';
#else
  RuntimeAction = 'Installing Microsoft Edge WebView2 Runtime.';
  RuntimeSource = 'the bundled offline installer';
  RuntimeRecovery = 'Restart Windows and try Full offline setup again.';
#endif

var
  RuntimeProgress: TOutputMarqueeProgressWizardPage;

procedure InitializeWizard;
begin
  RuntimeProgress := CreateOutputMarqueeProgressPage('Microsoft Edge WebView2', RuntimeAction);
end;

procedure RemoveOldBrand(Name: String);
begin
  DeleteFile(ExpandConstant('{app}\') + Name + '.exe');
  DeleteFile(ExpandConstant('{app}\') + Name + '.dll');
  DeleteFile(ExpandConstant('{app}\') + Name + '.deps.json');
  DeleteFile(ExpandConstant('{app}\') + Name + '.runtimeconfig.json');
  DeleteFile(ExpandConstant('{userprograms}\') + Name + '\' + Name + '.lnk');
  RemoveDir(ExpandConstant('{userprograms}\') + Name);
  DeleteFile(ExpandConstant('{userdesktop}\') + Name + '.lnk');
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
  begin
    RemoveOldBrand('Markdown to Word');
    RemoveOldBrand('QuillLatch');
  end;
end;

function HasRuntimeIn(Root: Integer): Boolean;
var
  Version: String;
  PackedVersion: Int64;
begin
  Result := RegQueryStringValue(Root, WebViewClient, 'pv', Version) and
    StrToVersion(Version, PackedVersion) and (PackedVersion > 0);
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

  Log('Installing Microsoft Edge WebView2 Runtime using ' + RuntimeSource + '.');
  if not WizardSilent then
  begin
    RuntimeProgress.Show;
    RuntimeProgress.Animate;
  end;
  try
    ExtractTemporaryFile('WebView2RuntimeSetup.exe');
    if not Exec(ExpandConstant('{tmp}\WebView2RuntimeSetup.exe'), '/silent /install', '', SW_HIDE,
        ewWaitUntilTerminated, ExitCode) then
      Result := 'Windows could not start Microsoft Edge WebView2 setup.'
    else if HasRuntimeIn(HKCU) or HasRuntimeIn(HKLM32) or HasRuntimeIn(HKLM64) then
    begin
      if ExitCode = 3010 then NeedsRestart := True;
    end
    else
      Result := 'Microsoft Edge WebView2 Runtime could not be installed.';
  finally
    if not WizardSilent then RuntimeProgress.Hide;
  end;
  if Result <> '' then
    Result := Result + ' Error ' + IntToStr(ExitCode) + '. ' + RuntimeRecovery;
end;
