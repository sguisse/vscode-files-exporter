import typescriptEslint from 'typescript-eslint';

export default typescriptEslint.config(
    { ignores: ['dist/**', 'node_modules/**'] },
    {
        files: ['**/*.ts'],
        plugins: {
            '@typescript-eslint': typescriptEslint.plugin
        },
        languageOptions: {
            parser: typescriptEslint.parser,
            ecmaVersion: 2022,
            sourceType: 'module'
        },
        rules: {
            '@typescript-eslint/naming-convention': ['warn', {
                selector: 'import',
                format: ['camelCase', 'PascalCase']
            }],
            'curly': ['error', 'multi-line'],
            'eqeqeq': 'error',
            'no-throw-literal': 'error',
            'semi': 'error'
        }
    },
    {
        files: [
            'src/interfaces/rag/**/*.ts',
            'src/services/rag/**/*.ts',
            'src/mcp/**/*.ts'
        ],
        extends: [...typescriptEslint.configs.recommendedTypeChecked],
        languageOptions: {
            parserOptions: {
                projectService: true
            }
        },
        rules: {
            '@typescript-eslint/explicit-function-return-type': 'error',
            '@typescript-eslint/explicit-member-accessibility': 'error',
            '@typescript-eslint/no-explicit-any': 'error',
            '@typescript-eslint/no-floating-promises': 'error',
            'complexity': ['error', 10],
            'max-depth': ['error', 3],
            'max-params': ['error', 3],
            'max-classes-per-file': ['error', 1],
            'max-lines': ['warn', { max: 300, skipBlankLines: true, skipComments: true }],
            'max-lines-per-function': ['warn', { max: 45, skipBlankLines: true, skipComments: true }],
            'no-restricted-imports': ['error', {
                paths: [{ name: 'vscode', message: 'RAG core must remain VS Code agnostic.' }]
            }]
        }
    }
);