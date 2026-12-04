param(
    [Parameter(Mandatory)][string]$Compact,
    [Parameter(Mandatory)][string]$Full
)

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Run this test only on a disposable GitHub-hosted Windows runner.'
}

$client = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$machine = "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application"
$registrations = @(
    @{ Key = "HKCU:\SOFTWARE\$client"; Root = "$env:LOCALAPPDATA\Microsoft\EdgeWebView\Application"; Scope = @() }
    @{ Key = "HKLM:\SOFTWARE\WOW6432Node\$client"; Root = $machine; Scope = @('--system-level') }
    @{ Key = "HKLM:\SOFTWARE\$client"; Root = $machine; Scope = @('--system-level') }
)
$installPath = Join-Path $env:RUNNER_TEMP 'QuillLatch-install-test'
$app = Join-Path $installPath 'QuillLatch.exe'

function Get-RuntimeVersion($Registration) {
    $value = Get-ItemPropertyValue -LiteralPath $Registration.Key -Name 'pv' -ErrorAction SilentlyContinue
    $version = $null
    if ([Version]::TryParse($value, [ref]$version) -and $version -gt [Version]'0.0.0.0') {
        $version.ToString()
    }
}

function Test-Runtime {
    foreach ($registration in $registrations) {
        if (Get-RuntimeVersion $registration) { return $true }
    }
    return $false
}

function Remove-RunnerRuntime {
    foreach ($registration in $registrations) {
        $version = Get-RuntimeVersion $registration
        if (!$version) { continue }
        $setup = Join-Path $registration.Root "$version\Installer\setup.exe"
        if (!(Test-Path -LiteralPath $setup)) { throw "Missing WebView2 maintenance program at $setup." }
        $signature = Get-AuthenticodeSignature -LiteralPath $setup
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,') {
            throw 'The WebView2 maintenance program does not have a valid Microsoft signature.'
        }
        $arguments = @('--uninstall', '--msedgewebview', '--force-uninstall') + $registration.Scope
        $process = Start-Process -FilePath $setup -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
        if ($process.ExitCode -notin 0, 19 -or (Test-Path -LiteralPath (Join-Path $registration.Root "$version\msedgewebview2.exe"))) {
            throw "WebView2 maintenance did not remove version $version. Exit $($process.ExitCode)."
        }
    }
    if (Test-Runtime) { throw 'WebView2 is still registered on the test runner.' }
}

function Test-Setup($Installer, $Case, $ExpectedExit, $ExpectedLog) {
    $log = Join-Path $env:RUNNER_TEMP "$Case.log"
    $arguments = '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/DIR=`"$installPath`"", "/LOG=`"$log`""
    $process = Start-Process -FilePath (Resolve-Path -LiteralPath $Installer).Path -ArgumentList $arguments -WindowStyle Hidden -PassThru
    if (!$process.WaitForExit(120000)) {
        $process.Kill($true)
        throw "$Case timed out."
    }
    $content = Get-Content -LiteralPath $log -Raw
    if ($process.ExitCode -ne $ExpectedExit -or !$content.Contains($ExpectedLog)) {
        Write-Output $content
        throw "$Case had an unexpected result, exit $($process.ExitCode)."
    }
    Write-Output "$Case passed."
}

Remove-RunnerRuntime
$rule = "QuillLatch offline test $([guid]::NewGuid())"
New-NetFirewallRule -Name $rule -DisplayName $rule -Direction Outbound -Action Block -RemoteAddress Internet | Out-Null
try {
    Test-Setup $Compact 'compact-offline-without-runtime' 7 'Connect to the internet and run Compact setup again'
    if ((Test-Path -LiteralPath $app) -or (Test-Runtime)) { throw 'Failed setup must leave the app and runtime uninstalled.' }

    Test-Setup $Full 'full-offline-without-runtime' 0 'using the bundled offline installer'
    if (!(Test-Path -LiteralPath $app) -or !(Test-Runtime)) { throw 'Full offline setup did not install the app and runtime.' }

    Test-Setup $Compact 'compact-offline-with-runtime' 0 'Microsoft Edge WebView2 Runtime is already installed.'
} finally {
    Remove-NetFirewallRule -Name $rule
}
Remove-RunnerRuntime
if (Test-Runtime) { throw 'WebView2 was restored before the online test.' }
Test-Setup $Compact 'compact-online-without-runtime' 0 'using the Microsoft Evergreen Bootstrapper'
if (!(Test-Path -LiteralPath $app) -or !(Test-Runtime)) { throw 'Compact setup did not install the app and runtime.' }
