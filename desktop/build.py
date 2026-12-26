"""Build a local Windows 11 x64 development host with the system C# compiler."""
import hashlib
import io
import os
from pathlib import Path
import subprocess
import sys
from urllib.request import urlopen
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
OUT = ROOT / "local" / "desktop"
SDK = "1.0.3537.50"
DIGEST = "5ea526bbd728adda0da4d31219267e96460494a427e4894c4e09d9f320f4b9aa"
FILES = ("lib/net462/Microsoft.Web.WebView2.Core.dll",
         "lib/net462/Microsoft.Web.WebView2.WinForms.dll",
         "runtimes/win-x64/native/WebView2Loader.dll")


def dependencies():
    package = OUT / f"webview2-{SDK}.nupkg"
    if package.exists():
        raw = package.read_bytes()
    else:
        url = f"https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{SDK}/microsoft.web.webview2.{SDK}.nupkg"
        with urlopen(url, timeout=30) as response:
            raw = response.read(32 * 1024**2)
    if hashlib.sha256(raw).hexdigest() != DIGEST:
        raise ValueError("Unexpected WebView2 SDK digest. Build stopped.")
    if not package.exists():
        package.write_bytes(raw)
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        for name in FILES:
            path = OUT / Path(name).name
            data = archive.read(name)
            if not path.exists() or path.read_bytes() != data:
                path.write_bytes(data)


def build():
    OUT.mkdir(parents=True, exist_ok=True)
    dependencies()
    system = Path(os.environ["SystemRoot"])
    compiler = system / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    powershell = system / "System32/WindowsPowerShell/v1.0/powershell.exe"
    def run_script(script):
        subprocess.run([powershell, "-NoProfile", "-NonInteractive", "-Command", script],
                       check=True, cwd=OUT)
    run_script((HERE/"icon.ps1").read_text(encoding="utf-8"))
    python = Path(sys.executable)
    home = Path.home()
    if python.is_relative_to(home):
        executable = ('System.IO.Path.Combine(System.Environment.GetFolderPath('
                      'System.Environment.SpecialFolder.UserProfile), @"' + str(python.relative_to(home)) + '")')
    else:
        executable = '@"' + str(python) + '"'
    (OUT/"Interpreter.cs").write_text(
        'static class Interpreter { public static readonly string Python = ' + executable + '; }',
        encoding="utf-8-sig")
    subprocess.run([compiler, "/nologo", "/platform:x64", "/target:winexe", "/optimize+",
                    "/out:osu!lens.exe", "/win32icon:osu!lens.ico", "/reference:System.Windows.Forms.dll",
                    "/reference:System.Drawing.dll", *["/reference:"+Path(n).name for n in FILES[:2]],
                    "Interpreter.cs", HERE/"Lens.cs"], cwd=OUT, check=True)
    print(OUT/"osu!lens.exe")
    if "--shortcut" in sys.argv:
        run_script("""
        $ErrorActionPreference = 'Stop'
        $target = (Resolve-Path -LiteralPath 'osu!lens.exe').Path
        $file = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'osu!lens.lnk'
        $shell = New-Object -ComObject WScript.Shell
        $shortcut = $shell.CreateShortcut($file)
        if ((Test-Path -LiteralPath $file) -and $shortcut.TargetPath -ne $target) {
            throw 'A different osu!lens shortcut already exists.'
        }
        $shortcut.TargetPath = $target
        $shortcut.WorkingDirectory = (Get-Location).Path
        $shortcut.Description = 'osu!lens replay coach'
        $shortcut.IconLocation = $target + ',0'
        $shortcut.Save()
        Write-Output $file
        """)


if __name__ == "__main__":
    build()
