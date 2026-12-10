using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace MarkdownToWord.Desktop;

internal sealed partial class WindowAppearance
{
    private readonly Form window;
    private readonly StartupView startup;
    private readonly WebView2 editor;
    private readonly string file;
    private string theme = "system";
    private bool solid;

    internal WindowAppearance(Form window, StartupView startup, WebView2 editor, string profile)
    {
        this.window = window;
        this.startup = startup;
        this.editor = editor;
        file = Path.Combine(profile, "mdflow-window-appearance.txt");
        try
        {
            using var stream = File.OpenRead(file);
            if (stream.Length <= 16)
            {
                using var reader = new StreamReader(stream);
                var options = reader.ReadToEnd().Split(' ');
                if (options is [ "system" or "light" or "dark", "solid" or "glass" ])
                    (theme, solid) = (options[0], options[1] == "solid");
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        window.HandleCreated += (_, _) => Refresh();
        Refresh();
    }

    internal void Set(string? selection, bool useSolid)
    {
        if (selection is not ("system" or "light" or "dark") || (selection == theme && useSolid == solid)) return;
        (theme, solid) = (selection, useSolid);
        Refresh();
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file)!);
            File.WriteAllText(file, theme + (solid ? " solid" : " glass"));
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    internal void Refresh()
    {
        var highContrast = SystemInformation.HighContrast;
        var dark = !highContrast && (theme == "dark" || theme == "system" && SystemDark());
        var ground = highContrast ? SystemColors.Window : Rgb(dark ? 0x0b1422 : 0xedf3f9);
        var ink = highContrast ? SystemColors.WindowText : Rgb(dark ? 0xf1f3f7 : 0x18202c);
        var control = highContrast ? SystemColors.Control : Rgb(dark ? 0x101d2e : 0xf1f6fd);
        window.BackColor = editor.DefaultBackgroundColor = ground;
        startup.SetColors(ground, ink, control, dark, solid, highContrast);
        if (!window.IsHandleCreated) return;
        SetAttribute(20, dark ? 1 : 0); // DWMWA_USE_IMMERSIVE_DARK_MODE
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000)) return;
        var caption = solid ? ground : control;
        SetAttribute(35, highContrast ? -1 : ColorTranslator.ToWin32(caption)); // DWMWA_CAPTION_COLOR
        SetAttribute(36, highContrast ? -1 : ColorTranslator.ToWin32(ink)); // DWMWA_TEXT_COLOR
    }

    private static Color Rgb(int value) => Color.FromArgb(unchecked((int)0xff000000) | value);

    private static bool SystemDark()
    {
        try
        {
            return Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "AppsUseLightTheme", 1) is 0;
        }
        catch (Exception error) when (error is System.Security.SecurityException or UnauthorizedAccessException or IOException)
        {
            return false;
        }
    }

    private void SetAttribute(uint attribute, int value) =>
        DwmSetWindowAttribute(window.Handle, attribute, ref value, sizeof(int));

    [LibraryImport("dwmapi.dll")]
    private static partial int DwmSetWindowAttribute(nint window, uint attribute, ref int value, int size);
}
