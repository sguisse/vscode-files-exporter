//@ts-check

'use strict';

const path = require('path');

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

    entry: './src/extension.ts',
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: 'extension.js',
      libraryTarget: 'commonjs2'
    },
    externals: {
      vscode: 'commonjs vscode'
    },
    resolve: {
      extensions: ['.ts', '.js']
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          exclude: /node_modules/,
          use: [
            {
              loader: 'ts-loader'
            }
          ]
        }
      ]
    },
    devtool: isProduction ? 'nosources-source-map' : 'source-map',
    infrastructureLogging: {
      level: 'log'
    }
  };

  return [extensionConfig];
};