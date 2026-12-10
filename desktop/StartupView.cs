using System.Drawing.Drawing2D;

namespace MarkdownToWord.Desktop;

internal sealed class StartupView : TableLayoutPanel
{
    private readonly StartupIdentity identity = new();
    private readonly Label title = new() { Text = Program.Title, AutoSize = true, Anchor = AnchorStyles.None,
        Font = new Font(SystemFonts.MessageBoxFont!.FontFamily, 36, FontStyle.Bold) };
    private readonly Label tagline = new() { Text = "Unified Document Studio", AutoSize = true, Anchor = AnchorStyles.None };
    private readonly Label status = new() { AutoSize = true, Anchor = AnchorStyles.None, TextAlign = ContentAlignment.MiddleCenter };
    private readonly FlowLayoutPanel actions = new() { AutoSize = true, Anchor = AnchorStyles.None, Visible = false,
        FlowDirection = FlowDirection.LeftToRight, WrapContents = false };
    private bool showLighting;
    private Color lighting;

    internal Button Retry { get; } = new() { Text = "Try again", AutoSize = true, FlatStyle = FlatStyle.Flat };
    internal Button Exit { get; } = new() { Text = "Exit MdFlow", AutoSize = true, FlatStyle = FlatStyle.Flat };

    internal StartupView()
    {
        Dock = DockStyle.Fill;
        ColumnCount = 1;
        RowCount = 7;
        ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        for (var i = 0; i < 5; i++) RowStyles.Add(new RowStyle(SizeType.AutoSize));
        RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        Controls.Add(identity, 0, 1);
        Controls.Add(title, 0, 2);
        Controls.Add(tagline, 0, 3);
        Controls.Add(status, 0, 4);
        Controls.Add(actions, 0, 5);
        actions.Controls.Add(Retry);
        actions.Controls.Add(Exit);
        status.AccessibleRole = AccessibleRole.StatusBar;
        SizeChanged += (_, _) => ScaleLayout();
        ScaleLayout();
    }

    private void ScaleLayout()
    {
        identity.Size = new Size(LogicalToDeviceUnits(162), LogicalToDeviceUnits(129));
        status.Margin = new Padding(0, LogicalToDeviceUnits(28), 0, LogicalToDeviceUnits(7));
        status.MaximumSize = new Size(Math.Max(100, Math.Min(Width - 32, LogicalToDeviceUnits(460))), LogicalToDeviceUnits(112));
    }

    internal void SetColors(Color ground, Color ink, Color control, bool dark, bool solid, bool highContrast)
    {
        BackColor = ground;
        ForeColor = ink;
        showLighting = !solid && !highContrast;
        lighting = dark ? Color.FromArgb(22, 51, 92) : Color.FromArgb(207, 226, 252);
        status.ForeColor = highContrast ? ink : dark ? Color.FromArgb(174, 194, 220) : Color.FromArgb(71, 93, 120);
        Retry.BackColor = Exit.BackColor = control;
        Retry.ForeColor = Exit.ForeColor = ink;
        identity.SetPalette(ground, dark, solid, highContrast);
        Invalidate();
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
        base.OnPaintBackground(e);
        if (!showLighting || ClientSize.Width < 2 || ClientSize.Height < 2) return;
        using var brush = new LinearGradientBrush(ClientRectangle, lighting, BackColor, LinearGradientMode.ForwardDiagonal);
        brush.InterpolationColors = new ColorBlend
        {
            Colors = [lighting, BackColor, BackColor, lighting],
            Positions = [0f, .28f, .74f, 1f],
        };
        e.Graphics.FillRectangle(brush, ClientRectangle);
    }

    internal void ShowStage(string stage)
    {
        actions.Visible = false;
        identity.ShowLoading(true);
        tagline.Text = "Unified Document Studio";
        status.Text = stage;
    }

    internal void ShowFailure(string detail)
    {
        identity.ShowLoading(false);
        tagline.Text = "MdFlow couldn’t start";
        status.Text = detail;
        actions.Visible = true;
        Retry.Focus();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) title.Font.Dispose();
        base.Dispose(disposing);
    }
}
