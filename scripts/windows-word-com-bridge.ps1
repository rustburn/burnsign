<#
.SYNOPSIS
  SignCraft Windows Microsoft Word COM -> PDF HTTP Conversion Bridge
.DESCRIPTION
  Runs on any Windows machine with Microsoft Word installed.
  Listens on HTTP (default http://+:8765/convert) and converts uploaded .docx bytes
  into 100% native 1:1 Microsoft Word PDF using Word.Application COM Automation.
  Set NATIVE_WORD_CONVERTER_URL=http://<windows-host>:8765/convert in SignCraft server env.
#>
param(
  [int]$Port = 8765,
  [string]$AuthToken = $env:NATIVE_WORD_CONVERTER_TOKEN
)

$ErrorActionPreference = 'Stop'
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://+:$Port/")
$listener.Start()
Write-Host "[SignCraft Word COM Bridge] Listening on http://+:$Port/convert"

$wdExportFormatPDF = 17

while ($listener.IsListening) {
  $context = $listener.GetContext()
  $req = $context.Request
  $res = $context.Response

  try {
    if ($req.HttpMethod -eq 'GET' -and $req.Url.AbsolutePath -eq '/health') {
      $body = [System.Text.Encoding]::UTF8.GetBytes('{"ok":true,"engine":"windows-word-com"}')
      $res.ContentType = 'application/json'
      $res.StatusCode = 200
      $res.OutputStream.Write($body, 0, $body.Length)
      $res.Close()
      continue
    }

    if ($req.HttpMethod -ne 'POST' -or $req.Url.AbsolutePath -ne '/convert') {
      $res.StatusCode = 404
      $res.Close()
      continue
    }

    if ($AuthToken) {
      $authHeader = $req.Headers['Authorization']
      if ($authHeader -ne "Bearer $AuthToken") {
        $res.StatusCode = 401
        $res.Close()
        continue
      }
    }

    $extHeader = ($req.Headers['X-Office-Ext'] | Out-String).Trim().ToLower()
    if (-not $extHeader) { $extHeader = 'docx' }
    if ($extHeader -notin @('docx', 'doc', 'xlsx', 'xls')) { $extHeader = 'docx' }

    $tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("signcraft-office-" + [guid]::NewGuid().ToString('N'))
    [System.IO.Directory]::CreateDirectory($tmpDir) | Out-Null
    $inFile = Join-Path $tmpDir ("input." + $extHeader)
    $outPdf = Join-Path $tmpDir 'output.pdf'

    $ms = New-Object System.IO.MemoryStream
    $req.InputStream.CopyTo($ms)
    [System.IO.File]::WriteAllBytes($inFile, $ms.ToArray())
    $ms.Dispose()

    if ($extHeader -in @('xlsx', 'xls')) {
      $excel = $null
      $wb = $null
      try {
        $excel = New-Object -ComObject Excel.Application
        $excel.Visible = $false
        $excel.DisplayAlerts = $false
        $wb = $excel.Workbooks.Open($inFile, 0, $true)
        $wb.ExportAsFixedFormat(0, $outPdf)
      } finally {
        if ($wb) { $wb.Close($false) | Out-Null; [System.Runtime.InteropServices.Marshal]::ReleaseComObject($wb) | Out-Null }
        if ($excel) { $excel.Quit() | Out-Null; [System.Runtime.InteropServices.Marshal]::ReleaseComObject($excel) | Out-Null }
        [GC]::Collect()
        [GC]::WaitForPendingFinalizers()
      }
    } else {
      $word = $null
      $doc = $null
      try {
        $word = New-Object -ComObject Word.Application
        $word.Visible = $false
        $word.DisplayAlerts = 0
        $doc = $word.Documents.Open($inFile, $false, $true, $false)
        $doc.ExportAsFixedFormat($outPdf, $wdExportFormatPDF)
      } finally {
        if ($doc) { $doc.Close($false) | Out-Null; [System.Runtime.InteropServices.Marshal]::ReleaseComObject($doc) | Out-Null }
        if ($word) { $word.Quit($false) | Out-Null; [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null }
        [GC]::Collect()
        [GC]::WaitForPendingFinalizers()
      }
    }

    $pdfBytes = [System.IO.File]::ReadAllBytes($outPdf)
    $res.ContentType = 'application/pdf'
    $res.Headers.Add('X-Conversion-Engine', 'windows-word-com')
    $res.StatusCode = 200
    $res.OutputStream.Write($pdfBytes, 0, $pdfBytes.Length)
    $res.Close()
  } catch {
    $errBytes = [System.Text.Encoding]::UTF8.GetBytes($_.Exception.Message)
    $res.StatusCode = 500
    $res.OutputStream.Write($errBytes, 0, $errBytes.Length)
    $res.Close()
  } finally {
    if ($tmpDir -and (Test-Path $tmpDir)) {
      Remove-Item -Path $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}
