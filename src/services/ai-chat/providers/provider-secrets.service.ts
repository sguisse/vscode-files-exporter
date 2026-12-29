import * as vscode from 'vscode';

const SECRET_KEY_PREFIX = 'filesExporter.aiChat.secret.';

export class ProviderSecretsService {
    constructor(private readonly secrets: vscode.SecretStorage) {}

    public normalizeRef(secretRef?: string): string {
        const raw = String(secretRef || '').trim();
        if (!raw) return '';
        return raw.replace(/[^a-zA-Z0-9._:-]+/g, '-');
    }

    private toStorageKey(secretRef: string): string {
        return `${SECRET_KEY_PREFIX}${this.normalizeRef(secretRef)}`;
    }

    public async getSecret(secretRef?: string): Promise<string | undefined> {
        const clean = String(secretRef || '').trim();
        if (!clean) return undefined;
        if (clean.startsWith('env:')) {
            const envName = clean.slice(4).trim();
            const envVal = envName ? process.env[envName] : undefined;
            return envVal && envVal.trim() ? envVal.trim() : undefined;
        }
        const stored = await this.secrets.get(this.toStorageKey(clean));
        return stored && stored.trim() ? stored.trim() : undefined;
    }

    public async hasSecret(secretRef?: string): Promise<boolean> {
        const val = await this.getSecret(secretRef);
        return Boolean(val);
    }

    public async setSecret(secretRef: string, value: string): Promise<void> {
        const cleanRef = this.normalizeRef(secretRef);
        if (!cleanRef) {
            throw new Error('Cannot store secret: secretRef cannot be empty.');
        }
        await this.secrets.store(this.toStorageKey(cleanRef), value.trim());
    }

    public async deleteSecret(secretRef: string): Promise<void> {
        const cleanRef = this.normalizeRef(secretRef);
        if (!cleanRef) return;
        await this.secrets.delete(this.toStorageKey(cleanRef));
    }

    public async promptConfigureSecret(
        secretRef: string,
        targetName: string
    ): Promise<'saved' | 'deleted' | 'cancelled'> {
        const clean = String(secretRef || '').trim();
        if (!clean) {
            return 'cancelled';
        }
        if (clean.startsWith('env:')) {
            const envName = clean.slice(4).trim();
            const present = Boolean(envName && process.env[envName]?.trim());
            vscode.window.showInformationMessage(
                `${targetName} reads its token from environment variable "${envName}" (${present ? 'currently set' : 'not set'}). Switch secretRef to a plain alias in targets.yaml to store it in VS Code SecretStorage.`
            );
            return 'cancelled';
        }

        const exists = await this.hasSecret(clean);
        if (exists) {
            const action = await vscode.window.showQuickPick(
                [
                    { label: '$(key) Update stored API key', action: 'set' as const },
                    { label: '$(trash) Clear stored API key', action: 'delete' as const }
                ],
                { title: `Provider Secret: ${targetName} (${clean})` }
            );
            if (!action) return 'cancelled';
            if (action.action === 'delete') {
                await this.deleteSecret(clean);
                return 'deleted';
            }
        }

        const value = await vscode.window.showInputBox({
            title: `Set API Key for ${targetName}`,
            prompt: `Stored encrypted in VS Code SecretStorage under alias "${clean}" (never written to targets.yaml)`,
            password: true,
            ignoreFocusOut: true
        });
        if (!value || !value.trim()) {
            return 'cancelled';
        }
        await this.setSecret(clean, value);
        return 'saved';
    }
}
