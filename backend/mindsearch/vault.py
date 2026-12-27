"""Only the bundled engine and native password prompt see the credentials."""
import os
import subprocess
import sys


def vault():
    if sys.platform == "win32":
        from keyring.backends.Windows import WinVaultKeyring
        return WinVaultKeyring()
    from keyring.backends.macOS import Keyring
    return Keyring()


def get(name):
    return vault().get_password("MindSearch." + name, name) or ""


def put(name, value):
    service = "MindSearch." + name
    if value:
        vault().set_password(service, name, value)
    elif get(name):
        vault().delete_password(service, name)


def prompt(name):
    if name not in {"brave", "tavily", "github", "openai", "mistral"}:
        raise ValueError("Unknown provider")
    title = f"MindSearch - {name.title()} API key"
    if sys.platform == "darwin":
        result = subprocess.run(["/usr/bin/osascript", "-e",
            f'text returned of (display dialog "{title}" default answer "" with hidden answer)'],
            capture_output=True, timeout=180)
    else:
        script = r"""
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object Windows.Forms.Form
$form.Text = 'TITLE'
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.Width = 440
$form.Height = 145
$box = New-Object Windows.Forms.TextBox
$box.UseSystemPasswordChar = $true
$box.SetBounds(15,15,390,25)
$save = New-Object Windows.Forms.Button
$save.Text = 'Save'
$save.SetBounds(315,55,90,30)
$save.DialogResult = 'OK'
$form.AcceptButton = $save
$form.Controls.AddRange(@($box,$save))
if ($form.ShowDialog() -eq 'OK') { [Console]::Write($box.Text) }
"""
        exe = os.path.join(os.environ["SystemRoot"], "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
        result = subprocess.run([exe, "-NoProfile", "-STA", "-Command", script.replace("TITLE", title)],
                                creationflags=subprocess.CREATE_NO_WINDOW, capture_output=True, timeout=180)
    return result.stdout.decode().strip() if result.returncode == 0 else ""
