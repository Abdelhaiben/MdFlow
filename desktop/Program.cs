using System.Runtime.InteropServices;

namespace MarkdownToWord.Desktop;

internal static partial class Program
{
    internal const string Title = "MdFlow";
    private const string InstanceName = @"Local\MarkdownToWord.AbdelhaiBenmoussa";

    [STAThread]
    private static void Main(string[] args)
    {
        if (args.Length != 0)
        {
            IntegrationBroker.RunClipperAsync(args[0]).GetAwaiter().GetResult();
            return;
        }
        var isolated = IntegrationBroker.Profile != IntegrationBroker.DefaultProfile;
        using var instance = new Mutex(true, isolated ? InstanceName + "." + IntegrationBroker.ProfileId(IntegrationBroker.Profile) : InstanceName,
            out bool firstInstance);
        if (!firstInstance)
        {
            if (!isolated) FocusExistingWindow();
            return;
        }

        ApplicationConfiguration.Initialize();
        Application.Run(new DesktopWindow());
    }

    private static void FocusExistingWindow()
    {
        for (int attempt = 0; attempt < 30; attempt++)
        {
            nint window = FindWindow(null, Title);
            if (window != 0)
            {
                if (IsIconic(window)) ShowWindowAsync(window, 9); // SW_RESTORE
                SetForegroundWindow(window);
                return;
            }
            Thread.Sleep(100);
        }
    }

    [LibraryImport("user32.dll", EntryPoint = "FindWindowW", StringMarshalling = StringMarshalling.Utf16)]
    private static partial nint FindWindow(string? className, string title);

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool IsIconic(nint window);

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool ShowWindowAsync(nint window, int command);

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SetForegroundWindow(nint window);
}
