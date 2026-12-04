/**
 * Builds the billing user guide PDF from guide.html and the pictures in screens/.
 * The PDF is written to the Downloads folder.
 *
 * Usage (from this folder): node build-pdf.cjs
 * To update the guide: edit guide.html, replace pictures in screens/, run again.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const html = path.join(__dirname, 'guide.html');
const out = path.join(os.homedir(), 'Downloads', 'Billing-User-Guide.pdf');

// Every picture the guide names must exist, so the PDF never has a blank box.
const source = fs.readFileSync(html, 'utf8');
const missing = [...source.matchAll(/<img src="([^"]+)"/g)]
  .map((match) => match[1])
  .filter((file) => !fs.existsSync(path.join(__dirname, file)));
if (missing.length > 0) {
  console.error('Missing pictures:', missing.join(', '));
  process.exit(1);
}

const browser = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].find((file) => fs.existsSync(file));
if (!browser) {
  console.error('Edge or Chrome is needed to print the guide to PDF.');
  process.exit(1);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'billing-guide-'));
try {
  execFileSync(
    browser,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      `--user-data-dir=${profile}`,
      '--no-pdf-header-footer',
      `--print-to-pdf=${out}`,
      pathToFileURL(html).href,
    ],
    { stdio: 'ignore', timeout: 120000 },
  );
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}

const size = fs.statSync(out).size;
console.log(`${out}  ${Math.round(size / 1024)} KB`);
