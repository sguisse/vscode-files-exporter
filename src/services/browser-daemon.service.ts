import * as fs from 'fs';
import * as path from 'path';

export interface PlaywrightLocatorLike {
    first(): PlaywrightLocatorLike;
    nth(index: number): PlaywrightLocatorLike;
    count(): Promise<number>;
    isVisible(): Promise<boolean>;
    isEnabled(): Promise<boolean>;
    click(): Promise<void>;
    fill(value: string): Promise<void>;
    innerText(): Promise<string>;
    evaluate<R>(pageFunction: (element: any) => R): Promise<R>;
}

export interface PlaywrightPageLike {
    isClosed(): boolean;
    close(): Promise<void>;
    url(): string;
    title(): Promise<string>;
    goto(url: string, options?: { waitUntil?: string }): Promise<unknown>;
    waitForTimeout(timeout: number): Promise<void>;
    screenshot(options: { path: string; fullPage?: boolean }): Promise<unknown>;
    locator(selector: string): PlaywrightLocatorLike;
    getByText(text: string, options?: { exact?: boolean }): PlaywrightLocatorLike;
    keyboard: {
        press(key: string): Promise<void>;
        insertText(text: string): Promise<void>;
    };
}

export interface PlaywrightContextLike {
    pages(): PlaywrightPageLike[];
    newPage(): Promise<PlaywrightPageLike>;
    addInitScript(script: string): Promise<void>;
    close(): Promise<void>;
    on(event: 'close', listener: () => void): void;
}

export interface PlaywrightChromiumLike {
    launchPersistentContext(userDataDir: string, options?: Record<string, unknown>): Promise<PlaywrightContextLike>;
}

declare const __non_webpack_require__: NodeRequire | undefined;

export interface BrowserDaemonAcquireOptions {
    profileDir: string;
    headless: boolean;
    idleTimeoutMs: number;
}

export interface BrowserDaemonStatus {
    running: boolean;
    headless: boolean;
    profileDir: string;
    openPages: number;
}

type Logger = (message: string) => void;

/**
 * Manages a warm, long-lived persistent Playwright Chrome context shared across
 * AI Chat tabs and coordinated with Notebook Sync to prevent SingletonLock conflicts.
 */
export class BrowserDaemonService {
    private context?: PlaywrightContextLike;
    private activeProfileDir = '';
    private activeHeadless = false;
    private pages = new Map<string, PlaywrightPageLike>();
    private idleTimer?: NodeJS.Timeout;
    private idleTimeoutMs = 30 * 60 * 1000;
    private launchPromise?: Promise<PlaywrightContextLike>;

    constructor(private readonly log: Logger = () => {}) {}

    public getStatus(): BrowserDaemonStatus {
        const openPages = Array.from(this.pages.values()).filter((p) => !p.isClosed()).length;
        return {
            running: Boolean(this.context),
            headless: this.activeHeadless,
            profileDir: this.activeProfileDir,
            openPages
        };
    }

    private loadChromium(): PlaywrightChromiumLike {
        try {
            const req = typeof __non_webpack_require__ === 'function' ? __non_webpack_require__ : require;
            return (req('playwright-core') as { chromium: PlaywrightChromiumLike }).chromium;
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            throw new Error(`Playwright is unavailable (requires VS Code with Node 20+): ${msg}`);
        }
    }

    private refreshIdleTimer(idleTimeoutMs: number): void {
        this.idleTimeoutMs = Math.max(60 * 1000, idleTimeoutMs);
        if (this.idleTimer) {
            clearTimeout(this.idleTimer);
            this.idleTimer = undefined;
        }
        if (!this.context) {
            return;
        }
        this.idleTimer = setTimeout(() => {
            this.log('💤 [BrowserDaemon] Idle timeout reached; closing warm Chrome session.');
            void this.dispose();
        }, this.idleTimeoutMs);
        this.idleTimer.unref?.();
    }

    public async acquireContext(options: BrowserDaemonAcquireOptions): Promise<PlaywrightContextLike> {
        const resolvedProfile = path.resolve(options.profileDir);
        if (this.context) {
            if (this.activeProfileDir === resolvedProfile && this.activeHeadless === options.headless) {
                this.refreshIdleTimer(options.idleTimeoutMs);
                return this.context;
            }
            await this.dispose();
        }

        if (this.launchPromise) {
            return this.launchPromise;
        }

        this.launchPromise = (async () => {
            await fs.promises.mkdir(resolvedProfile, { recursive: true });
            const chromium = this.loadChromium();
            const baseLaunch = {
                headless: options.headless,
                viewport: null as null,
                chromiumSandbox: true,
                ignoreDefaultArgs: ['--enable-automation']
            };

            let ctx: PlaywrightContextLike;
            try {
                ctx = await chromium.launchPersistentContext(resolvedProfile, {
                    ...baseLaunch,
                    channel: 'chrome'
                });
            } catch {
                ctx = await chromium.launchPersistentContext(resolvedProfile, baseLaunch);
            }

            await ctx.addInitScript("Object.defineProperty(navigator, 'webdriver', { get: () => undefined });");
            this.context = ctx;
            this.activeProfileDir = resolvedProfile;
            this.activeHeadless = options.headless;
            ctx.on('close', () => {
                if (this.context === ctx) {
                    this.context = undefined;
                    this.pages.clear();
                    if (this.idleTimer) {
                        clearTimeout(this.idleTimer);
                        this.idleTimer = undefined;
                    }
                }
            });
            this.refreshIdleTimer(options.idleTimeoutMs);
            this.log(`🌐 [BrowserDaemon] Warm Chrome session ready (${options.headless ? 'headless' : 'visible'}).`);
            return ctx;
        })();

        try {
            return await this.launchPromise;
        } finally {
            this.launchPromise = undefined;
        }
    }

    public async getOrCreatePage(
        key: string,
        options: BrowserDaemonAcquireOptions & { forceNew?: boolean }
    ): Promise<PlaywrightPageLike> {
        const ctx = await this.acquireContext(options);
        const existing = this.pages.get(key);
        if (existing && !existing.isClosed() && !options.forceNew) {
            this.refreshIdleTimer(options.idleTimeoutMs);
            return existing;
        }
        if (existing && !existing.isClosed() && options.forceNew) {
            try {
                await existing.close();
            } catch {
                // ignore closed tab errors
            }
        }
        const openPages = ctx.pages().filter((p) => !p.isClosed());
        const page = openPages.length === 1 && openPages[0].url() === 'about:blank'
            ? openPages[0]
            : await ctx.newPage();
        this.pages.set(key, page);
        this.refreshIdleTimer(options.idleTimeoutMs);
        return page;
    }

    public async releaseProfile(profileDir: string): Promise<void> {
        if (!this.context) {
            return;
        }
        if (path.resolve(profileDir) === this.activeProfileDir) {
            this.log('🔄 [BrowserDaemon] Releasing warm Chrome profile for Notebook Sync.');
            await this.dispose();
        }
    }

    public async dispose(): Promise<void> {
        if (this.idleTimer) {
            clearTimeout(this.idleTimer);
            this.idleTimer = undefined;
        }
        const ctx = this.context;
        this.context = undefined;
        this.pages.clear();
        if (ctx) {
            try {
                await ctx.close();
            } catch {
                // ignore already closed browser
            }
        }
    }
}
