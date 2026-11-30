import { spawn } from "child_process";
import { pathToFileURL } from "url";

export class LinuxClipboardService {

    public async copyFilesToClipboard(files: string[], timeoutMs: number = 10000): Promise<string> {
        if (!files || files.length === 0) {
            return "TX_EMPTY";
        }

        return new Promise((resolve, reject) => {
            const payload = files.map(f => pathToFileURL(f).toString()).join("\n");

            const child = spawn("xclip", ["-selection", "clipboard", "-t", "text/uri-list", "-i"]);

            let settled = false;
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

            child.stderr.on("data", d => { err += d.toString(); });

            child.on("error", (spawnErr) => {
                clearTimeout(timer);
                if (settled) {
                    return;
                }
                settled = true;
                reject(spawnErr);
            });

            child.on("close", code => {
                clearTimeout(timer);
                if (settled) {
                    return;
                }
                settled = true;
                if (code === 0) {
                    resolve("TX_OK");
                } else {
                    reject(new Error(err.trim() || "clipboard_linux_failed"));
                }
            });

            child.stdin.on("error", () => {
                // Handled via close/error lifecycle
            });
            child.stdin.write(payload, "utf8");
            child.stdin.end();
        });
    }
}