# Use the existing osu!lens vector mark at Windows icon sizes.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore,WindowsBase
$drawing = New-Object Windows.Media.DrawingVisual
$ctx = $drawing.RenderOpen()
$brush = [Windows.Media.BrushConverter]::new()
$white = $brush.ConvertFromString('#F4F4F5')
$ctx.DrawRoundedRectangle($brush.ConvertFromString('#0A0A0B'), $null, [Windows.Rect]::new(0,0,44,44),10,10)
$ctx.DrawEllipse($null,[Windows.Media.Pen]::new($white,2.6),[Windows.Point]::new(22,22),16,16)
$ctx.DrawEllipse($null,[Windows.Media.Pen]::new($white,2.2),[Windows.Point]::new(18,26),10,10)
$ctx.DrawEllipse($brush.ConvertFromString('#6FE8CF'),$null,[Windows.Point]::new(28,16),4.3,4.3)
$ctx.Close()
$sizes = @(16,24,32,48,64,128,256)
$output = [IO.BinaryWriter]::new([IO.File]::Create((Join-Path (Get-Location) 'osu!lens.ico')))
try {
    $output.Write([uint16]0)
    $output.Write([uint16]1)
    $output.Write([uint16]$sizes.Count)
    $offset = 6+16*$sizes.Count
    $images = foreach ($size in $sizes) {
        $dpi = 96*$size/44
        $bitmap = [Windows.Media.Imaging.RenderTargetBitmap]::new($size,$size,$dpi,$dpi,[Windows.Media.PixelFormats]::Pbgra32)
        $bitmap.Render($drawing)
        $png = [Windows.Media.Imaging.PngBitmapEncoder]::new()
        $png.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
        $stream = [IO.MemoryStream]::new()
        $png.Save($stream)
        $output.Write([byte]($size % 256))
        $output.Write([byte]($size % 256))
        $output.Write([uint16]0)
        $output.Write([uint16]1)
        $output.Write([uint16]32)
        $output.Write([uint32]$stream.Length)
        $output.Write([uint32]$offset)
        $offset += $stream.Length
        $stream
    }
    foreach ($stream in $images) { $output.Write($stream.ToArray()); $stream.Dispose() }
} finally { $output.Dispose() }
