Add-Type -AssemblyName System.Drawing
$dir = "d:\Project\PC\VT eBooks Library\apps\desktop\src-tauri\icons"
if (-not (Test-Path $dir)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
}
$bmp = New-Object System.Drawing.Bitmap 128, 128
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(40, 50, 75))
$brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
$font = New-Object System.Drawing.Font("Arial", 32, [System.Drawing.FontStyle]::Bold)
$format = New-Object System.Drawing.StringFormat
$format.Alignment = [System.Drawing.StringAlignment]::Center
$format.LineAlignment = [System.Drawing.StringAlignment]::Center
$rect = New-Object System.Drawing.RectangleF 0, 0, 128, 128
$g.DrawString("VT", $font, $brush, $rect, $format)

$bmp.Save("$dir\128x128.png", [System.Drawing.Imaging.ImageFormat]::Png)

$bmp32 = New-Object System.Drawing.Bitmap $bmp, 32, 32
$bmp32.Save("$dir\32x32.png", [System.Drawing.Imaging.ImageFormat]::Png)

$bmp256 = New-Object System.Drawing.Bitmap $bmp, 256, 256
$bmp256.Save("$dir\128x128@2x.png", [System.Drawing.Imaging.ImageFormat]::Png)

$hIcon = $bmp.GetHicon()
$icon = [System.Drawing.Icon]::FromHandle($hIcon)
$fs = New-Object System.IO.FileStream "$dir\icon.ico", ([System.IO.FileMode]::Create)
$icon.Save($fs)
$fs.Close()

Copy-Item "$dir\128x128.png" "$dir\icon.icns"
Write-Host "Icons generated successfully in $dir"
