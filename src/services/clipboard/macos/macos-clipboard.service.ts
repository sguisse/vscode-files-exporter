import { spawn } from "child_process";

export class MacOSClipboardService {

    public async copyFilesToClipboard(files: string[], timeoutMs: number = 10000): Promise<string> {
        if (!files || files.length === 0) {
            return "TX_EMPTY";
        }

        return new Promise((resolve, reject) => {
            const jxa = `
ObjC.import('AppKit');

var pb = $.NSPasteboard.generalPasteboard;
pb.clearContents;

var paths = ${JSON.stringify(files)};
var urls = $.NSMutableArray.alloc.init;

for (var i = 0; i < paths.length; i++) {
    urls.addObject($.NSURL.fileURLWithPath(paths[i]));
}

pb.writeObjects(urls);

$.NSThread.sleepForTimeInterval(0.2);

"TX_OK";
`;

            const child = spawn("osascript", ["-l", "JavaScript", "-"]);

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

            child.on("close", code => {
                clearTimeout(timer);
                if (settled) {
                    return;
                }
                settled = true;
                if (code === 0) {
                    resolve(out.trim());
                } else {
                    reject(new Error(err.trim() || "clipboard_macos_failed"));
                }
            });

            child.stdin.on("error", () => {
                // Handled via close/error lifecycle
            });
            child.stdin.write(jxa, "utf8");
            child.stdin.end();
        });
    }

    /** Returns the absolute paths of files copied in Finder (public.file-url items); empty when none. */
    public async readFilesFromClipboard(timeoutMs: number = 10000): Promise<string[]> {
        const jxa = `
ObjC.import('AppKit');
var items = $.NSPasteboard.generalPasteboard.pasteboardItems;
var res = [];
if (items) {
    for (var i = 0; i < items.count; i++) {
        var str = items.objectAtIndex(i).stringForType('public.file-url');
        if (str) res.push($.NSURL.URLWithString(str).path.js);
    }
}
JSON.stringify(res);
`;
        return new Promise((resolve) => {
            const child = spawn("osascript", ["-l", "JavaScript", "-"]);
            let settled = false;
            let out = "";
            const finish = (paths: string[]) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(paths);
            };
            const timer = setTimeout(() => {
                try {
                    child.kill();
                } catch {
                    // already exited
                }
                finish([]);
            }, timeoutMs);
            child.stdout.on("data", d => { out += d.toString(); });
            child.on("error", () => finish([]));
            child.on("close", () => {
                try {
                    const parsed: unknown = JSON.parse(out || "[]");
                    finish(Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === "string") : []);
                } catch {
                    finish([]);
                }
            });
            child.stdin.on("error", () => finish([]));
            child.stdin.write(jxa, "utf8");
            child.stdin.end();
        });
    }

    // OPTIONAL SAFE VERIFY (kept)
    public async verifyClipboard(expected: string[]): Promise<boolean> {
        return new Promise(resolve => {
            const script = `
ObjC.import('AppKit');

var pb = $.NSPasteboard.generalPasteboard;
var items = pb.pasteboardItems;
var res = [];

if (items) {
    for (var i = 0; i < items.count; i++) {
        var it = items.objectAtIndex(i);
        var str = it.stringForType("public.file-url");
        if (str) res.push(str.toString());
    }
}

JSON.stringify(res);
`;

            const child = spawn("osascript", ["-l", "JavaScript", "-"]);

            let out = "";

            child.stdout.on("data", d => { out += d.toString(); });

            child.on("error", () => {
                resolve(false);
            });

            child.on("close", () => {
                try {
                    const actual = JSON.parse(out || "[]");
                    resolve(actual.length >= expected.length);
                } catch {
                    resolve(false);
                }
            });

            child.stdin.on("error", () => {
                resolve(false);
            });
            child.stdin.write(script, "utf8");
            child.stdin.end();
        });
    }
}