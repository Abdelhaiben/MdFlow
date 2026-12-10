using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace MarkdownToWord.Desktop;

internal sealed partial class StartupIdentity : Control
{
    private static readonly PointF[] Sheet = [new(0, 0), new(41, 0), new(57, 16), new(57, 72), new(0, 72)];
    private static readonly PointF[] Fold = [new(41, 0), new(41, 16), new(57, 16)];
    private readonly Stopwatch elapsed = new();
    private readonly System.Windows.Forms.Timer motion = new() { Interval = 33 };
    private const double Duration = 1050;
    private bool dark, solid, highContrast, loading, allowsMotion;

    internal StartupIdentity()
    {
        Anchor = AnchorStyles.None;
        TabStop = false;
        SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint, true);
        motion.Tick += (_, _) =>
        {
            if (elapsed.Elapsed.TotalMilliseconds >= Duration) motion.Stop();
            Invalidate();
        };
        VisibleChanged += (_, _) => UpdateMotion();
    }

    internal void SetPalette(Color ground, bool dark, bool solid, bool highContrast)
    {
        BackColor = ground;
        (this.dark, this.solid, this.highContrast) = (dark, solid, highContrast);
        allowsMotion = !highContrast && SystemInformation.UIEffectsEnabled &&
            SystemParametersInfo(0x1042, 0, out int clientAnimation, 0) && clientAnimation != 0;
        UpdateMotion();
        Invalidate();
    }

    internal void ShowLoading(bool active)
    {
        if (loading != active)
        {
            loading = active;
            if (active) elapsed.Reset();
        }
        UpdateMotion();
        Invalidate();
    }

    private void UpdateMotion()
    {
        if (!Visible || !loading || !allowsMotion)
        {
            motion.Stop();
            return;
        }
        if (!elapsed.IsRunning) elapsed.Start();
        motion.Enabled = elapsed.Elapsed.TotalMilliseconds < Duration;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        if (ClientSize.Width == 0 || ClientSize.Height == 0) return;
        var graphics = e.Graphics;
        graphics.SmoothingMode = SmoothingMode.AntiAlias;
        graphics.ScaleTransform(ClientSize.Width / 146f, ClientSize.Height / 116f);
        var t = allowsMotion && loading ? Math.Min(1, elapsed.Elapsed.TotalMilliseconds / Duration) : 1;
        var travel = (float)Math.Pow(1 - t, 3);

        var edge = highContrast ? SystemColors.WindowText : Rgb(dark ? 0x7dcfff : 0x2a65c9);
        var ink = highContrast ? SystemColors.WindowText : Rgb(dark ? 0xe6f7ff : 0x15458c);
        var back = highContrast ? SystemColors.Window : Rgb(dark ? 0x163957 : 0xabcdf7);
        var middle = highContrast ? SystemColors.Window : Rgb(dark ? 0x1c53a1 : 0xc7defb);
        var front = highContrast ? SystemColors.Window : Rgb(dark ? 0x2464e8 : 0xf9fcff);
        if (!solid && !highContrast)
        {
            back = Color.FromArgb(180, back);
            middle = Color.FromArgb(222, middle);
        }

        using var outline = new Pen(edge, 1.1f) { LineJoin = LineJoin.Round };
        DrawSheet(graphics, 26 - 8 * travel, 14 + 10 * travel, back, outline);
        DrawSheet(graphics, 39 - 5 * travel, 22 + 5 * travel, middle, outline);
        DrawSheet(graphics, 52 + 4 * travel, 30 - 6 * travel, front, outline);

        graphics.TranslateTransform(52 + 4 * travel, 30 - 6 * travel);
        graphics.DrawLines(outline, Fold);
        using var rules = new Pen(ink, 2.4f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
        graphics.DrawLine(rules, 13, 33, 41, 33);
        graphics.DrawLine(rules, 13, 43, 41, 43);
        graphics.DrawLine(rules, 13, 53, 29, 53);
    }

    private static void DrawSheet(Graphics graphics, float x, float y, Color color, Pen outline)
    {
        var state = graphics.Save();
        graphics.TranslateTransform(x, y);
        using var fill = new SolidBrush(color);
        graphics.FillPolygon(fill, Sheet);
        graphics.DrawPolygon(outline, Sheet);
        graphics.Restore(state);
    }

    private static Color Rgb(int value) => Color.FromArgb(unchecked((int)0xff000000) | value);

    [LibraryImport("user32.dll", EntryPoint = "SystemParametersInfoW")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SystemParametersInfo(uint action, uint parameter, out int value, uint flags);

    protected override void Dispose(bool disposing)
    {
        if (disposing) motion.Dispose();
        base.Dispose(disposing);
    }
}
