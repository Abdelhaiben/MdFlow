using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace MarkdownToWord.Desktop;

internal sealed class DesktopWindow : Form
{
    private static readonly int Port = IntegrationBroker.Profile != IntegrationBroker.DefaultProfile &&
        int.TryParse(Environment.GetEnvironmentVariable("MDFLOW_DESKTOP_PORT"), out int port) && port is >= 1024 and <= 65535
        ? port : 18766;
    private static readonly Uri AppAddress = new($"http://127.0.0.1:{Port}/");
    // Keep the original profile path so upgrades retain drafts and templates.
    private static readonly string DataFolder = IntegrationBroker.Profile;

    private readonly WebView2 editor = new() { Dock = DockStyle.Fill, Visible = false };
    private readonly StartupView startup = new();
    private readonly WindowAppearance appearance;
    private readonly CancellationTokenSource closing = new();
    private Process? backend;
    private TaskCompletionSource<bool>? workspaceReady;
    private bool startupComplete;
    private TaskCompletionSource<bool>? draftFlushed;
    private TaskCompletionSource<bool>? updateDraftReady;
    private bool updating;
    private bool installing;
    private bool closePending;
    private bool readyToClose;
    private readonly IntegrationBroker integrations;

    internal DesktopWindow()
    {
        integrations = new IntegrationBroker(DataFolder, message =>
            editor.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(message)),
            () => !closing.IsCancellationRequested && !updating && !closePending && editor.CoreWebView2?.Source == AppAddress.AbsoluteUri);
        Text = Program.Title;
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        appearance = new WindowAppearance(this, startup, editor, DataFolder);
        StartPosition = FormStartPosition.CenterScreen;
        var screen = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1260, 850);
        Size = new Size(Math.Min(1260, screen.Width), Math.Min(850, screen.Height));
        MinimumSize = new Size(580, 450);
        Controls.Add(editor);
        Controls.Add(startup);
        startup.ShowStage("Starting the local service…");
        Shown += StartEditor;
        startup.Retry.Click += StartEditor;
        startup.Exit.Click += (_, _) => Close();
        FormClosing += CloseEditor;
    }

    protected override void WndProc(ref Message message)
    {
        base.WndProc(ref message);
        if (message.Msg is 0x0015 or 0x001a or 0x031a) appearance?.Refresh();
    }

    private async void StartEditor(object? sender, EventArgs e)
    {
        try
        {
            startup.ShowStage("Starting the local service…");
            var service = StartBackendAsync(closing.Token);
            var browser = InitializeBrowserAsync(closing.Token);
            await Task.WhenAll(service, browser);
            startup.ShowStage("Opening your workspace…");
            var webView = await browser;
            workspaceReady = new(TaskCreationOptions.RunContinuationsAsynchronously);
            webView.Navigate(AppAddress.AbsoluteUri);
            await workspaceReady.Task.WaitAsync(TimeSpan.FromSeconds(35), closing.Token);
            startupComplete = true;
            editor.Visible = true;
            startup.Visible = false;
            editor.Focus();
        }
        catch (OperationCanceledException) when (closing.IsCancellationRequested)
        {
        }
        catch (WebView2RuntimeNotFoundException)
        {
            await StopBackendAsync();
            if (!closing.IsCancellationRequested)
                startup.ShowFailure("Microsoft Edge WebView2 is missing. Run MdFlow Setup to install it, then try again.");
        }
        catch (Exception error)
        {
            if (closing.IsCancellationRequested) return;
            await StopBackendAsync();
            if (!closing.IsCancellationRequested)
                startup.ShowFailure(error is TimeoutException
                    ? "The workspace took too long to respond. Try again or exit MdFlow."
                    : error.Message);
        }
        finally { workspaceReady = null; }
    }

    private async Task<CoreWebView2> InitializeBrowserAsync(CancellationToken cancellation)
    {
        if (editor.CoreWebView2 is { } existing) return existing;
        var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: DataFolder)
            .WaitAsync(TimeSpan.FromSeconds(25), cancellation);
        await editor.EnsureCoreWebView2Async(environment).WaitAsync(TimeSpan.FromSeconds(25), cancellation);
        var webView = editor.CoreWebView2 ?? throw new InvalidOperationException("The workspace renderer did not initialize.");
        webView.Settings.AreDevToolsEnabled = false;
        webView.Settings.IsStatusBarEnabled = false;
        webView.NavigationStarting += Navigate;
        webView.NewWindowRequested += OpenNewWindow;
        webView.WebMessageReceived += ReceiveMessage;
        webView.NavigationCompleted += (_, result) =>
        {
            if (!result.IsSuccess) workspaceReady?.TrySetException(
                new InvalidOperationException("The local workspace could not load (" + result.WebErrorStatus + ")."));
        };
        return webView;
    }

    private async Task StartBackendAsync(CancellationToken cancellation)
    {
        var appDirectory = Path.Combine(AppContext.BaseDirectory, "app");
        var start = new ProcessStartInfo(Path.Combine(appDirectory, "runtime", "python", "python.exe"))
        {
            WorkingDirectory = appDirectory,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        foreach (string argument in new[] { "-B", "-u", "app.py", "--desktop", "--port", Port.ToString() })
            start.ArgumentList.Add(argument);
        if (DataFolder != IntegrationBroker.DefaultProfile)
            start.Environment["MDFLOW_AI_PROFILE"] = Path.Combine(DataFolder, "AI");

        var process = Process.Start(start) ?? throw new InvalidOperationException("The conversion server could not start.");
        backend = process;
        var errors = process.StandardError.ReadToEndAsync();
        string? ready = await process.StandardOutput.ReadLineAsync(cancellation).AsTask()
            .WaitAsync(TimeSpan.FromSeconds(20), cancellation);
        if (ready != $"{Program.Title} is ready at {AppAddress.GetLeftPart(UriPartial.Authority)}")
        {
            string details = (await errors.WaitAsync(TimeSpan.FromSeconds(2), cancellation)).Trim();
            if (details.StartsWith($"Port {Port} is unavailable.", StringComparison.Ordinal))
                throw new InvalidOperationException("The local service address is in use. Close the app using it, then try again.");
            throw new InvalidOperationException(details.Length == 0 ? "The local service did not respond. Try again or exit MdFlow." : details);
        }
    }

    private static bool IsAppAddress(string? address) =>
        Uri.TryCreate(address, UriKind.Absolute, out var uri) &&
        uri.Scheme == AppAddress.Scheme && uri.Host == AppAddress.Host &&
        uri.Port == AppAddress.Port && uri.UserInfo.Length == 0;

    private void Navigate(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (IsAppAddress(e.Uri) || e.Uri == "about:blank")
        {
            integrations.Dispose();
            return;
        }
        e.Cancel = true;
        if (e.IsUserInitiated) OpenExternal(e.Uri);
    }

    private void OpenNewWindow(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        e.Handled = true;
        if (e.IsUserInitiated) OpenExternal(e.Uri);
    }

    private void OpenExternal(string address)
    {
        if (!Uri.TryCreate(address, UriKind.Absolute, out var uri) ||
            uri.Scheme is not ("https" or "http" or "mailto")) return;

        try
        {
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true })?.Dispose();
        }
        catch (Win32Exception)
        {
            MessageBox.Show(this, "Windows could not open this link.", Program.Title, MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
    }

    private void ReceiveMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!IsAppAddress(e.Source)) return;
        try
        {
            using var message = JsonDocument.Parse(e.WebMessageAsJson);
            var root = message.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("type", out var type)
                || type.ValueKind != JsonValueKind.String) return;
            if (e.Source == AppAddress.AbsoluteUri)
            {
                switch (type.GetString())
                {
                    case "workspace-ready":
                        workspaceReady?.TrySetResult(true);
                        break;
                    case "workspace-restoring" when workspaceReady is not null:
                        startup.ShowStage("Restoring saved documents…");
                        break;
                    case "workspace-startup-failed":
                        workspaceReady?.TrySetException(new InvalidOperationException("Your workspace could not open. Try again or exit MdFlow."));
                        break;
                    case "workspace-appearance" when root.TryGetProperty("theme", out var theme) &&
                        theme.ValueKind == JsonValueKind.String && root.TryGetProperty("solid", out var solid) &&
                        solid.ValueKind is JsonValueKind.True or JsonValueKind.False:
                        appearance.Set(theme.GetString(), solid.GetBoolean());
                        break;
                }
            }
            if (e.Source == AppAddress.AbsoluteUri && type.GetString() is { } integrationType &&
                integrationType.StartsWith("integration-", StringComparison.Ordinal))
                integrations.Handle(integrationType, root, action => BeginInvoke(action));
            if (type.GetString() == "draft-flushed" && root.TryGetProperty("ready", out var flushed))
                draftFlushed?.TrySetResult(flushed.ValueKind == JsonValueKind.True);
            if (type.GetString() == "update-now" && root.TryGetProperty("version", out var value)
                && value.ValueKind == JsonValueKind.String && value.GetString() is { Length: <= 20 } version
                && Regex.IsMatch(version, @"\A(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\z"))
                _ = UpdateAsync(version);
            if (type.GetString() == "update-draft-ready" && root.TryGetProperty("ready", out var ready))
                updateDraftReady?.TrySetResult(ready.ValueKind == JsonValueKind.True);
            if (type.GetString() == "pick-tectonic" && !closing.IsCancellationRequested && !updating)
            {
                using var picker = new OpenFileDialog
                {
                    Title = "Select Tectonic",
                    Filter = "Tectonic executable (tectonic.exe)|tectonic.exe",
                    CheckFileExists = true,
                    RestoreDirectory = true,
                };
                if (picker.ShowDialog(this) == DialogResult.OK)
                    editor.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new
                    {
                        type = "picked-tectonic", path = picker.FileName,
                    }));
            }
        }
        catch (JsonException)
        {
        }
    }

    private void PostUpdate(string state, string text, int? percent = null) =>
        editor.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            type = "update-state", state, text, percent,
        }));

    private async Task UpdateAsync(string version)
    {
        if (updating || closePending || closing.IsCancellationRequested) return;
        updating = true;
        integrations.Dispose();
        if (editor.CoreWebView2?.Source == AppAddress.AbsoluteUri)
            editor.CoreWebView2.PostWebMessageAsJson("""{"type":"integration-host","enabled":false}""");
        DirectoryInfo? stage = null;
        Process? downloader = null;
        Process? helper = null;
        try
        {
            PostUpdate("busy", "Downloading MdFlow…");
            var app = Path.Combine(AppContext.BaseDirectory, "app");
            var installed = Assembly.GetExecutingAssembly().GetName().Version!.ToString(3);
            stage = Directory.CreateTempSubdirectory("mdflow-update-");
            var download = new ProcessStartInfo(Path.Combine(app, "runtime", "python", "python.exe"))
            {
                WorkingDirectory = app, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true,
            };
            foreach (string argument in new[] { "-B", "-u", Path.Combine(app, "updates.py"), stage.FullName, installed, version })
                download.ArgumentList.Add(argument);
            downloader = Process.Start(download) ?? throw new InvalidOperationException("Couldn’t start the update download.");
            _ = downloader.StandardError.ReadToEndAsync();
            string? digest = null;
            string? failure = null;
            string? line;
            while ((line = await downloader.StandardOutput.ReadLineAsync(closing.Token)) is not null)
            {
                using var result = JsonDocument.Parse(line);
                var data = result.RootElement;
                if (data.TryGetProperty("percent", out var percent))
                    PostUpdate("busy", "Downloading MdFlow…", percent.GetInt32());
                else if (data.TryGetProperty("digest", out var hash)) digest = hash.GetString();
                else if (data.TryGetProperty("error", out var error)) failure = error.GetString();
            }
            await downloader.WaitForExitAsync(closing.Token);
            if (downloader.ExitCode != 0 || digest is null || !Regex.IsMatch(digest, @"\A[0-9a-f]{64}\z"))
                throw new InvalidOperationException(failure ?? "The update couldn’t be verified.");

            if (closePending) throw new InvalidOperationException("The update was paused while closing MdFlow.");
            updateDraftReady = new(TaskCreationOptions.RunContinuationsAsynchronously);
            var webView = editor.CoreWebView2;
            if (!IsAppAddress(webView?.Source)) throw new InvalidOperationException("Open the MdFlow workspace and try again.");
            webView!.PostWebMessageAsJson("""{"type":"prepare-update-drafts"}""");
            if (!await updateDraftReady.Task.WaitAsync(TimeSpan.FromMinutes(5), closing.Token))
            {
                PostUpdate("idle", "Update paused. Your drafts are still open.");
                return;
            }

            var run = new ProcessStartInfo(Path.Combine(stage.FullName, "python", "python.exe"))
            {
                WorkingDirectory = stage.FullName, UseShellExecute = false, CreateNoWindow = true,
            };
            foreach (string argument in new[] { "-B", Path.Combine(stage.FullName, "update_install.py"), version,
                         digest, Environment.ProcessId.ToString(), AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar) })
                run.ArgumentList.Add(argument);
            helper = Process.Start(run) ?? throw new InvalidOperationException("Couldn’t start Windows setup.");
            var signal = Path.Combine(stage.FullName, "ready");
            for (int attempt = 0; !File.Exists(signal); attempt++)
            {
                if (attempt >= 100 || helper.HasExited) throw new InvalidOperationException("Windows setup couldn’t get ready.");
                await Task.Delay(100, closing.Token);
            }
            if (closePending) throw new InvalidOperationException("The update was paused while closing MdFlow.");
            PostUpdate("busy", "Restarting to install MdFlow…");
            installing = true;
            Close();
        }
        catch (OperationCanceledException) when (closing.IsCancellationRequested)
        {
        }
        catch (Exception error) when (error is IOException or Win32Exception or InvalidOperationException
                                        or UnauthorizedAccessException or TimeoutException or JsonException or COMException)
        {
            if (!closing.IsCancellationRequested) PostUpdate("error", error.Message);
        }
        finally
        {
            updateDraftReady = null;
            updating = false;
            if (downloader is not null)
            {
                EndWorker(downloader);
                downloader.Dispose();
            }
            if (!installing)
            {
                if (helper is not null) EndWorker(helper);
                try { stage?.Delete(recursive: true); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
            helper?.Dispose();
        }
    }

    private static void EndWorker(Process process)
    {
        try
        {
            if (!process.HasExited)
            {
                process.Kill(entireProcessTree: true);
                process.WaitForExit(1000);
            }
        }
        catch (Win32Exception) { }
        catch (InvalidOperationException) { }
    }

    private async void CloseEditor(object? sender, FormClosingEventArgs e)
    {
        if (readyToClose) return;
        e.Cancel = true;
        if (closePending) return;
        closePending = true;
        integrations.Dispose();

        if (!installing && startupComplete && editor.CoreWebView2 is { } webView && IsAppAddress(webView.Source))
        {
            var ready = false;
            draftFlushed = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            try
            {
                webView.PostWebMessageAsJson("""{"type":"integration-host","enabled":false}""");
                webView.PostWebMessageAsJson("""{"type":"flush-before-close"}""");
                ready = await draftFlushed.Task.WaitAsync(TimeSpan.FromSeconds(7));
            }
            catch (Exception error) when (error is TimeoutException or InvalidOperationException or COMException)
            {
            }
            finally
            {
                draftFlushed = null;
            }
            if (!ready && MessageBox.Show(this,
                    "A draft may still need saving, or an import or export may still be running. Close anyway?",
                    Program.Title, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
            {
                closePending = false;
                try { webView.PostWebMessageAsJson("""{"type":"resume-after-close"}"""); }
                catch (Exception error) when (error is InvalidOperationException or COMException) { }
                return;
            }
        }

        closing.Cancel();
        await StopBackendAsync();
        readyToClose = true;
        BeginInvoke(Close);
    }

    private async Task StopBackendAsync()
    {
        if (backend is not { } process) return;
        backend = null;
        using (process)
        {
            try
            {
                process.StandardInput.Close();
                await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(3));
            }
            catch (Exception error) when (error is TimeoutException or IOException or InvalidOperationException)
            {
                try
                {
                    if (!process.HasExited) process.Kill(entireProcessTree: true);
                }
                catch (Exception killError) when (killError is InvalidOperationException or Win32Exception)
                {
                    // The process may have exited between HasExited and Kill.
                }
            }
        }
    }
}
