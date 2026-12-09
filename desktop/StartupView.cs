namespace MarkdownToWord.Desktop;

internal sealed class StartupView : TableLayoutPanel
{
    private readonly StartupIdentity identity = new();
    private readonly Label title = new() { Text = Program.Title, AutoSize = true, Anchor = AnchorStyles.None,
        Font = new Font(SystemFonts.MessageBoxFont!.FontFamily, 28, FontStyle.Bold) };
    private readonly Label tagline = new() { Text = "Write, organize and publish documents.", AutoSize = true, Anchor = AnchorStyles.None };
    private readonly Label status = new() { AutoSize = true, Anchor = AnchorStyles.None, TextAlign = ContentAlignment.MiddleCenter };
    private readonly FlowLayoutPanel actions = new() { AutoSize = true, Anchor = AnchorStyles.None, Visible = false,
        FlowDirection = FlowDirection.LeftToRight, WrapContents = false };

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
        identity.Size = new Size(LogicalToDeviceUnits(146), LogicalToDeviceUnits(116));
        status.Margin = new Padding(0, LogicalToDeviceUnits(14), 0, LogicalToDeviceUnits(7));
        status.MaximumSize = new Size(Math.Max(100, Math.Min(Width - 32, LogicalToDeviceUnits(460))), LogicalToDeviceUnits(112));
    }

    internal void SetColors(Color ground, Color ink, Color control, bool dark, bool solid, bool highContrast)
    {
        BackColor = ground;
        ForeColor = ink;
        status.ForeColor = highContrast ? ink : dark ? Color.FromArgb(174, 194, 220) : Color.FromArgb(71, 93, 120);
        Retry.BackColor = Exit.BackColor = control;
        Retry.ForeColor = Exit.ForeColor = ink;
        identity.SetPalette(ground, dark, solid, highContrast);
    }

    internal void ShowStage(string stage)
    {
        actions.Visible = false;
        identity.ShowLoading(true);
        tagline.Text = "Write, organize and publish documents.";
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
