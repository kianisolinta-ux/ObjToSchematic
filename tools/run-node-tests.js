const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SEARCH_DIRS = ['src', 'loc'];

function collectNodeTests(dir, out) {
    const absDir = path.join(ROOT, dir);
    if (!fs.existsSync(absDir)) {
        return;
    }
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    for (const entry of entries) {
        const relPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            collectNodeTests(relPath, out);
        } else if (entry.isFile() && entry.name.endsWith('.node_test.ts')) {
            out.push(relPath);
        }
    }
}

const testFiles = [];
for (const dir of SEARCH_DIRS) {
    collectNodeTests(dir, testFiles);
}
testFiles.sort();

if (testFiles.length === 0) {
    process.stderr.write('No *.node_test.ts files found.\n');
    process.exit(1);
}

const result = spawnSync(
    process.execPath,
    ['--test', '-r', 'ts-node/register', ...testFiles],
    {
        cwd: ROOT,
        stdio: 'inherit',
        env: {
            ...process.env,
            TS_NODE_FILES: 'true',
            TS_NODE_COMPILER_OPTIONS: JSON.stringify({ module: 'commonjs', target: 'es2019' }),
        },
    },
);

if (result.error) {
    process.stderr.write(`${result.error.message}\n`);
    process.exit(1);
}
process.exit(result.status ?? 1);
