# Pick a project folder, start Harness and open the sign-in link in the browser.
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Choose the project folder Harness may work in'
if ($dialog.ShowDialog() -ne 'OK') { exit }
Write-Host 'Starting Harness. Keep this window open; close it to stop.'
& "$PSScriptRoot\node.exe" "$PSScriptRoot\node_modules\harness\dist\server\cli\index.js" ui --project-root $dialog.SelectedPath 2>&1 | ForEach-Object {
  Write-Host $_
  if ("$_" -match 'http://127\.0\.0\.1:\d+/#key=\S+') { Start-Process $Matches[0] }
}
Read-Host 'Harness stopped. Press Enter to close'
