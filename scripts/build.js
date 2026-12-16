const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const outDir = path.join(rootDir, 'dist');
const tsconfig = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'tsconfig.json'), 'utf8'),
);

const { rootDir: _ignoredRoot, outDir: _ignoredOut, ...baseOptions } =
  tsconfig.compilerOptions ?? {};

const compilerOptions = {
  ...baseOptions,
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2021,
  declaration: false,
  sourceMap: false,
  inlineSourceMap: false,
};

function walk(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(fullPath));
    } else {
      files.push(fullPath);
    }
  }
  return files;
}

fs.rmSync(outDir, { recursive: true, force: true });

let compiledCount = 0;
let copiedAssets = 0;

for (const filePath of walk(srcDir)) {
  const relPath = path.relative(srcDir, filePath);
  if (filePath.endsWith('.spec.ts') || filePath.endsWith('.test.ts')) {
    continue;
  }

  if (filePath.endsWith('.ts')) {
    const source = fs.readFileSync(filePath, 'utf8');
    const result = ts.transpileModule(source, {
      fileName: filePath,
      compilerOptions,
      reportDiagnostics: true,
    });

    if (result.diagnostics && result.diagnostics.length > 0) {
      const formatted = ts.formatDiagnosticsWithColorAndContext(
        result.diagnostics,
        {
          getCanonicalFileName: (f) => f,
          getCurrentDirectory: () => rootDir,
          getNewLine: () => '\n',
        },
      );
      console.error(formatted);
      process.exit(1);
    }

    const destPath = path.join(outDir, relPath.replace(/\.ts$/, '.js'));
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, result.outputText);
    compiledCount += 1;
  } else {
    const destPath = path.join(outDir, relPath);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(filePath, destPath);
    copiedAssets += 1;
  }
}

console.log(
  `Built ${compiledCount} TypeScript files and copied ${copiedAssets} assets to dist/`,
);
