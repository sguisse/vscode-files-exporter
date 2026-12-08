import * as vscode from 'vscode';

const CHANNEL_NAME = 'files-exporter';
const ANSI_PATTERN = /\x1b\[[0-9;]*m/g;

let channel: vscode.OutputChannel | undefined;

export function getOutputChannel(): vscode.OutputChannel {
    channel ??= vscode.window.createOutputChannel(CHANNEL_NAME);
    return channel;
}

export function postTerminalLog(panel: vscode.WebviewPanel, text: string): void {
    panel.webview.postMessage({ command: 'terminalLog', text });
    getOutputChannel().append(text.replace(ANSI_PATTERN, ''));
}
