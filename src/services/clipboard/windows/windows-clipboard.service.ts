import { spawn } from "child_process";

export class WindowsClipboardService {

    public async copyFilesToClipboard(files: string[], timeoutMs: number = 10000): Promise<string> {
        if (!files || files.length === 0) {
            return "TX_EMPTY";
        }

        return new Promise((resolve, reject) => {
            // Pass JSON payload strictly over stdin ($input | ConvertFrom-Json) to prevent
            // PowerShell $() subexpression or backtick command injection on crafted filenames (CWE-78)
            const psCommand = [
                "Add-Type -AssemblyName System.Windows.Forms;",
                "$rawJson = [Console]::In.ReadToEnd();",
                "$paths = $rawJson | ConvertFrom-Json;",
                "$list = New-Object System.Collections.Specialized.StringCollection;",
                "foreach ($p in $paths) { if ($p) { [void]$list.Add([System.IO.Path]::GetFullPath([string]$p)) } };",
                "[System.Windows.Forms.Clipboard]::SetFileDropList($list);",
                "[System.Windows.Forms.Clipboard]::Flush();",
                "Write-Output 'TX_OK'"
            ].join(" ");

            const child = spawn("powershell.exe", [
                "-NoProfile",
                "-NonInteractive",
                "-STA",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                psCommand
            ]);

            let settled = false;
            let out = "";
            let err = "";

            const timer = setTimeout(() => {
                if (settled) {
                    return;
                }
                settled = true;
                try {
                    child.kill();
                } catch {
                    // Ignore kill error on exited process
                }
                reject(new Error("clipboard_transaction_timeout"));
            }, timeoutMs);

            child.stdout.on("data", d => { out += d.toString(); });
            child.stderr.on("data", d => { err += d.toString(); });

            child.on("error", (spawnErr) => {
                clearTimeout(timer);
                if (settled) {
                    return;
                }
                settled = true;
                reject(spawnErr);
            });

            child.on("close", (code) => {
                clearTimeout(timer);
                if (settled) {
                    return;
                }
                settled = true;
                if (code === 0) {
                    resolve(out.trim());
                } else {
                    reject(new Error(err.trim() || "clipboard_windows_failed"));
                }
            });

            child.stdin.on("error", () => {
                // Handled via close/error lifecycle
            });
            child.stdin.write(JSON.stringify(files), "utf8");
            child.stdin.end();
        });
    }
}