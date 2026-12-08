const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const dataFilename = path.resolve(__dirname, '../webview/js/components/emoji-data.js');
const emojiData = new Module(dataFilename, module);
emojiData.filename = dataFilename;
emojiData._compile(ts.transpileModule(fs.readFileSync(dataFilename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS }
}).outputText, dataFilename);

const filename = path.resolve(__dirname, '../webview/js/components/emoji-picker.js');
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = module.paths;
loaded.require = (request) => (request.endsWith('emoji-data.js') ? emojiData.exports : { bridge: {} });
loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS }
}).outputText, filename);
const { searchEmojis, getEmojiTrigger } = loaded.exports;

test('emoji completion searches bilingual names, accents, aliases and categories', () => {
    for (const query of ['rocket', 'fusée', 'fusee', 'launch']) {
        assert.ok(searchEmojis(query).some(entry => entry.emoji === '🚀'), query);
    }
    for (const query of ['red heart', 'coeur rouge', 'cœur rouge', '❤️']) {
        assert.ok(searchEmojis(query).some(entry => entry.emoji === '❤️'), query);
    }
    assert.ok(searchEmojis('developpeuse').some(entry => entry.emoji === '👩‍💻'));
    const rocket = searchEmojis('rocket').find(entry => entry.emoji === '🚀');
    const inCategory = searchEmojis('rocket', rocket.category).map(entry => entry.emoji);
    assert.ok(inCategory.includes('🚀'));
    assert.ok(searchEmojis('rocket', rocket.category).every(entry => entry.category === rocket.category));
    assert.equal(searchEmojis('rocket', rocket.category + 1).length, 0);
    assert.equal(searchEmojis('zzzznotanemoji').length, 0);
});

test('trigger follows the caret, preserves surrounding text, and ignores non-editable fields', () => {
    const field = {
        value: 'before ::fusee after', selectionStart: 14, selectionEnd: 14,
        matches: selector => selector !== ':disabled'
    };
    assert.deepEqual(getEmojiTrigger(field), { start: 7, end: 14, query: 'fusee' });
    field.value = '😀 ::';
    field.selectionStart = field.selectionEnd = field.value.length;
    assert.deepEqual(getEmojiTrigger(field), { start: 3, end: 5, query: '' });
    for (const flag of ['readOnly', 'disabled']) {
        assert.equal(getEmojiTrigger({ ...field, [flag]: true }), null);
    }
    assert.equal(getEmojiTrigger({ ...field, selectionEnd: 0 }), null);
    assert.equal(getEmojiTrigger({ ...field, selectionStart: null, selectionEnd: null }), null);
    assert.equal(getEmojiTrigger({ ...field, matches: () => false }), null);
    assert.equal(getEmojiTrigger({ ...field, value: 'ordinary text' }), null);
    assert.equal(getEmojiTrigger({ ...field, value: '::\n', selectionStart: 3, selectionEnd: 3 }), null);
});
