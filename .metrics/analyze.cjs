const fs = require('fs');

// Analyze ESLint JSON output
function analyzeESLint(jsonFile, name) {
  const data = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));

  const byRule = {};
  const byDir = {};
  let totalErrors = 0;
  let totalWarnings = 0;

  for (const file of data) {
    if (!file.messages || file.messages.length === 0) continue;

    // Get directory (first level under src)
    const parts = file.filePath.replace(/\\/g, '/').split('/');
    const srcIdx = parts.findIndex(p => p === 'src');
    let dir = srcIdx >= 0 && parts[srcIdx + 1] ? parts[srcIdx + 1] : 'root';

    for (const msg of file.messages) {
      const rule = msg.ruleId || 'parse-error';
      byRule[rule] = (byRule[rule] || 0) + 1;
      byDir[dir] = (byDir[dir] || 0) + 1;

      if (msg.severity === 2) totalErrors++;
      else totalWarnings++;
    }
  }

  console.log('\n=== ' + name + ' ESLint Summary ===');
  console.log('Total errors:', totalErrors);
  console.log('Total warnings:', totalWarnings);
  console.log('Total issues:', totalErrors + totalWarnings);

  console.log('\nBy Rule (top 20):');
  const sortedRules = Object.entries(byRule).sort((a, b) => b[1] - a[1]).slice(0, 20);
  for (const [rule, count] of sortedRules) {
    console.log('  ' + String(count).padStart(5) + '  ' + rule);
  }

  console.log('\nBy Directory:');
  const sortedDirs = Object.entries(byDir).sort((a, b) => b[1] - a[1]);
  for (const [dir, count] of sortedDirs) {
    console.log('  ' + String(count).padStart(5) + '  ' + dir);
  }

  return { byRule, byDir, totalErrors, totalWarnings };
}

// Analyze TypeScript output
function analyzeTypeScript(txtFile, name) {
  const content = fs.readFileSync(txtFile, 'utf8');
  const lines = content.split('\n').filter(l => l.includes('error TS'));

  const byCode = {};
  const byDir = {};

  for (const line of lines) {
    // Extract TS error code
    const codeMatch = line.match(/error (TS\d+)/);
    if (codeMatch) {
      const code = codeMatch[1];
      byCode[code] = (byCode[code] || 0) + 1;
    }

    // Extract directory
    const pathMatch = line.match(/^([^(]+)\(/);
    if (pathMatch) {
      const parts = pathMatch[1].replace(/\\/g, '/').split('/');
      const srcIdx = parts.findIndex(p => p === 'src');
      let dir = srcIdx >= 0 && parts[srcIdx + 1] ? parts[srcIdx + 1] : 'root';
      byDir[dir] = (byDir[dir] || 0) + 1;
    }
  }

  const total = lines.length;

  console.log('\n=== ' + name + ' TypeScript Summary ===');
  console.log('Total errors:', total);

  console.log('\nBy Error Code (top 20):');
  const sortedCodes = Object.entries(byCode).sort((a, b) => b[1] - a[1]).slice(0, 20);
  for (const [code, count] of sortedCodes) {
    console.log('  ' + String(count).padStart(5) + '  ' + code);
  }

  console.log('\nBy Directory:');
  const sortedDirs = Object.entries(byDir).sort((a, b) => b[1] - a[1]);
  for (const [dir, count] of sortedDirs) {
    console.log('  ' + String(count).padStart(5) + '  ' + dir);
  }

  return { byCode, byDir, total };
}

console.log('========================================');
console.log('   PHASE 0.2 BASELINE MEASUREMENTS');
console.log('========================================');

try {
  analyzeESLint('.metrics/eslint-frontend.json', 'Frontend');
} catch (e) {
  console.log('Frontend ESLint error:', e.message);
}

try {
  analyzeESLint('.metrics/eslint-backend.json', 'Backend');
} catch (e) {
  console.log('Backend ESLint error:', e.message);
}

try {
  analyzeTypeScript('.metrics/tsc-frontend.txt', 'Frontend');
} catch (e) {
  console.log('Frontend TypeScript error:', e.message);
}

try {
  analyzeTypeScript('.metrics/tsc-backend.txt', 'Backend');
} catch (e) {
  console.log('Backend TypeScript error:', e.message);
}
