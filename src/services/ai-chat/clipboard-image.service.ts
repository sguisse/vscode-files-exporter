import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';

export const CLIPBOARD_IMAGES_DIR = 'ai-chat-images';
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export async function saveClipboardImage(storagePath: string, dataUrl: unknown): Promise<string> {
    if (typeof dataUrl !== 'string' || dataUrl.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 22
        || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl)) {
        throw new Error('Expected a PNG image of at most 20 MB.');
    }
    const bytes = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
    if (bytes.length > MAX_IMAGE_BYTES || bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)
        || bytes.toString('ascii', 12, 16) !== 'IHDR') {
        throw new Error('The pasted image is not a valid PNG.');
    }
    const directory = path.join(storagePath, CLIPBOARD_IMAGES_DIR);
    await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 });
    if ((await fs.promises.lstat(directory)).isSymbolicLink()) {
        throw new Error('The clipboard image directory must not be a symbolic link.');
    }
    const file = path.join(directory, `img_${randomUUID()}.png`);
    await fs.promises.writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
    return file;
}

export function isClipboardImage(storagePath: string, filePath: string): boolean {
    const directory = path.join(storagePath, CLIPBOARD_IMAGES_DIR);
    if (!/^(?:img_)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/i.test(path.basename(filePath))
        || path.dirname(filePath) !== directory) return false;
    try {
        return !fs.lstatSync(directory).isSymbolicLink()
            && path.dirname(fs.realpathSync(filePath)) === fs.realpathSync(directory);
    } catch {
        return false;
    }
}

export async function readClipboardImage(storagePath: string, filePath: unknown): Promise<string> {
    if (typeof filePath !== 'string' || !isClipboardImage(storagePath, filePath)) {
        throw new Error('Image is not a saved clipboard image.');
    }
    const file = await fs.promises.open(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size < 24 || stat.size > MAX_IMAGE_BYTES) {
            throw new Error('Image is invalid or exceeds 20 MB.');
        }
        const bytes = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < bytes.length) {
            const result = await file.read(bytes, offset, bytes.length - offset, offset);
            if (!result.bytesRead) throw new Error('Image changed while being read.');
            offset += result.bytesRead;
        }
        if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE) || bytes.toString('ascii', 12, 16) !== 'IHDR') {
            throw new Error('The saved image is not a valid PNG.');
        }
        return `data:image/png;base64,${bytes.toString('base64')}`;
    } finally {
        await file.close();
    }
}
