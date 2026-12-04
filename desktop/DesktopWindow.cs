using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace MarkdownToWord.Desktop;

internal sealed class DesktopWindow : Form
{
    private const int Port = 18766;
    private static readonly Uri AppAddress = new($"http://127.0.0.1:{Port}/");
    // Keep the original profile path so upgrades retain drafts and templates.
    private static readonly string DataFolder = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Markdown to Word", "WebView2");

    private readonly Label status = new()
    {
        Dock = DockStyle.Fill,
        TextAlign = ContentAlignment.MiddleCenter,
        Text = $"Starting {Program.Title}…",
        Padding = new Padding(24),
    };
    private readonly WebView2 editor = new() { Dock = DockStyle.Fill, Visible = false };
    private readonly CancellationTokenSource closing = new();
    private Process? backend;
    private TaskCompletionSource? draftFlushed;
    private bool readyToClose;

    internal DesktopWindow()
    {
        Text = Program.Title;
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        var screen = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1260, 850);
        Size = new Size(Math.Min(1260, screen.Width), Math.Min(850, screen.Height));
        MinimumSize = new Size(580, 450);
        Controls.Add(editor);
        Controls.Add(status);
        Shown += StartEditor;
        FormClosing += CloseEditor;
    }

    private async void StartEditor(object? sender, EventArgs e)
    {
        try
        {
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: DataFolder)
                .WaitAsync(closing.Token);
            await editor.EnsureCoreWebView2Async(environment).WaitAsync(closing.Token);
            var webView = editor.CoreWebView2;
            webView.Settings.AreDevToolsEnabled = false;
            webView.Settings.IsStatusBarEnabled = false;
            webView.NavigationStarting += Navigate;
            webView.NewWindowRequested += OpenNewWindow;
            webView.WebMessageReceived += ReceiveMessage;
            webView.NavigationCompleted += (_, result) =>
            {
                if (closing.IsCancellationRequested || !IsAppAddress(webView.Source)) return;
                status.Visible = !result.IsSuccess;
                editor.Visible = result.IsSuccess;
                if (result.IsSuccess) editor.Focus();
                else status.Text = $"The workspace could not load. Close and reopen {Program.Title}.";
            };

            await StartBackendAsync(closing.Token);
            webView.Navigate(AppAddress.AbsoluteUri);
        }
        catch (OperationCanceledException) when (closing.IsCancellationRequested)
        {
        }
        catch (WebView2RuntimeNotFoundException)
        {
            status.Text = $"Microsoft Edge WebView2 is missing. Run the {Program.Title} setup again.";
        }
        catch (Exception error)
        {
            if (closing.IsCancellationRequested) return;
            await StopBackendAsync();
            if (!closing.IsCancellationRequested)
                status.Text = $"{Program.Title} could not start.\n\n{error.Message}";
        }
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

        var process = Process.Start(start) ?? throw new InvalidOperationException("The conversion server could not start.");
        backend = process;
        var errors = process.StandardError.ReadToEndAsync();
        string? ready = await process.StandardOutput.ReadLineAsync(cancellation).AsTask()
            .WaitAsync(TimeSpan.FromSeconds(20), cancellation);
        if (ready != $"{Program.Title} is ready at {AppAddress.GetLeftPart(UriPartial.Authority)}")
        {
            string details = (await errors.WaitAsync(TimeSpan.FromSeconds(2), cancellation)).Trim();
            throw new InvalidOperationException(details.Length == 0 ? "The conversion server did not report readiness." : details);
        }
    }

    private static bool IsAppAddress(string? address) =>
        Uri.TryCreate(address, UriKind.Absolute, out var uri) &&
        uri.Scheme == AppAddress.Scheme && uri.Host == AppAddress.Host &&
        uri.Port == AppAddress.Port && uri.UserInfo.Length == 0;

    private void Navigate(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (IsAppAddress(e.Uri) || e.Uri == "about:blank") return;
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
        if (IsAppAddress(e.Source) && e.WebMessageAsJson == "\"draft-flushed\"")
            draftFlushed?.TrySetResult();
    }

    private async void CloseEditor(object? sender, FormClosingEventArgs e)
    {
        if (readyToClose) return;
        e.Cancel = true;
        if (closing.IsCancellationRequested) return;
        closing.Cancel();

        // Let the editor finish its IndexedDB write before WebView2 closes.
        if (editor.CoreWebView2 is { } webView && IsAppAddress(webView.Source))
        {
            draftFlushed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            try
            {
                webView.PostWebMessageAsJson("""{"type":"flush-before-close"}""");
                await draftFlushed.Task.WaitAsync(TimeSpan.FromSeconds(3));
            }
            catch (Exception error) when (error is TimeoutException or InvalidOperationException or COMException)
            {
            }
        }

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
