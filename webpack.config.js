//@ts-check
'use strict';

const path = require('path');
const webviewHtmlBuilder = require('./dev-tools/webview-builder/build-webview-html.js');

const buildWebviewHtml = typeof webviewHtmlBuilder === 'function'
  ? webviewHtmlBuilder
  : webviewHtmlBuilder.buildWebviewHtml;

class WebviewHtmlBuilderPlugin {
  apply(compiler) {
    let htmlDeps = [];

    compiler.hooks.beforeCompile.tap('WebviewHtmlBuilderPlugin', () => {
      const result = buildWebviewHtml();
      htmlDeps = result.dependencies;
    });

    compiler.hooks.afterCompile.tap('WebviewHtmlBuilderPlugin', (compilation) => {
      for (const dep of htmlDeps) {
        compilation.fileDependencies.add(dep);
      }
    });
  }
}

/** @typedef {import('webpack').Configuration} WebpackConfig **/

/**
 * @param {Record<string, unknown>} _env
 * @param {{ mode?: string }} argv
 * @returns {WebpackConfig[]}
 */
module.exports = (_env, argv) => {
  const isProduction = argv && argv.mode === 'production';

  /** @type {WebpackConfig} */
  const extensionConfig = {
    target: 'node',
    mode: isProduction ? 'production' : 'development',
    entry: {
      extension: './src/extension.ts',
      'rag-parser-worker': './src/services/rag/rag-worker.ts',
      'rag-mcp-stdio': './src/mcp/rag-mcp-stdio.ts'
    },
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: '[name].js',
      libraryTarget: 'commonjs2'
    },
    externals: {
      vscode: 'commonjs vscode',
      // Optional native binding that `pg` only loads on request
      'pg-native': 'commonjs pg-native'
    },
    resolve: {
      extensions: ['.ts', '.js'],
      // TypeScript rewrites `./x.ts` imports to `./x.js` on emit
      extensionAlias: { '.js': ['.ts', '.js'] }
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          exclude: /node_modules/,
          use: [
            {
              loader: 'ts-loader',
              options: {
                onlyCompileBundledFiles: true
              }
            }
          ]
        }
      ]
    },
    plugins: [new WebviewHtmlBuilderPlugin()],
    devtool: isProduction ? 'nosources-source-map' : 'source-map',
    infrastructureLogging: {
      level: 'log'
    }
  };

  return [extensionConfig];
};