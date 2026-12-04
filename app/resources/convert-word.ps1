param(
    [Parameter(Mandatory = $true)][string] $Source,
    [Parameter(Mandatory = $true)][string] $Output
)

$ErrorActionPreference = 'Stop'
$word = $null
$document = $null
try {
    $word = New-Object -ComObject Word.Application
    $word.AutomationSecurity = 3
    $word.DisplayAlerts = 0
    $document = $word.Documents.Open([ref]$Source, [ref]$false, [ref]$true, [ref]$false)
    switch ([IO.Path]::GetExtension($Output)) {
        '.pdf' { $document.ExportAsFixedFormat($Output, 17) }
        '.rtf' { $document.SaveAs2([ref]$Output, [ref]6, [ref]$false, [ref]'', [ref]$false) }
        '.odt' { $document.SaveAs2([ref]$Output, [ref]23, [ref]$false, [ref]'', [ref]$false) }
        default { throw 'Unsupported output format.' }
    }
} finally {
    try {
        if ($null -ne $document) { $document.Close([ref]0) }
    } finally {
        if ($null -ne $word) { $word.Quit([ref]0) }
    }
}
