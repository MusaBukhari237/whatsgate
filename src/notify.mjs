import { spawn } from 'node:child_process';
import { log } from './common.mjs';

// Windows shows toasts only for a registered app ID, so this borrows Windows PowerShell's.
const appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';
const xmlText = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Open owner apps (web or desktop) show their own notifications. The service only
// raises a Windows toast when none is open.
export const watchers = { count: 0 };

export function notify(title, body, url) {
  if (process.platform !== 'win32') return undefined;
  const xml = `<toast activationType="protocol" launch="${xmlText(url)}"><visual><binding template="ToastGeneric">` +
    `<text>${xmlText(title)}</text><text>${xmlText(body)}</text></binding></visual></toast>`;
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null',
    '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null',
    '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
    `$xml.LoadXml('${xml.replaceAll("'", "''")}')`,
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${appId}').Show((New-Object Windows.UI.Notifications.ToastNotification $xml))`,
  ].join('\n');
  const child = spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden',
    '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
  ], { windowsHide: true, stdio: 'ignore' });
  child.on('error', (error) => log(`notification failed: ${error.message}`));
  child.on('exit', (code) => { if (code) log(`notification failed with exit code ${code}`); });
  return child;
}

export function notifyApproval(request) {
  if (watchers.count > 0) return;
  const what = [request.summary?.title, request.summary?.targetName ?? request.summary?.target].filter(Boolean).join(': ');
  notify(`${request.connectionName} needs your approval`, `${what} (${request.account}). Open Whatsgate to approve or reject.`, 'whatsgate://approvals');
}
