const pptxgen = require('pptxgenjs');
const html2pptx = require('./html2pptx.js');
const path = require('path');
const os = require('os');

(async () => {
  const pptx = new pptxgen();
  pptx.layout = 'LAYOUT_16x9';
  pptx.author = 'Data Ops';
  pptx.title = '数据运营平台建设背景 — 现状两大核心痛点';

  await html2pptx(path.join(__dirname, 'slide1.html'), pptx, {
    tmpDir: path.join(os.tmpdir(), 'h2p')
  });

  const out = path.join(__dirname, '..', '数据运营平台-现状问题-v2.pptx');
  await pptx.writeFile({ fileName: out });
  console.log('OK ->', out);
})().catch(e => { console.error('FAILED:', e.message || e); process.exit(1); });
