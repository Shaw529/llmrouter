const sharp = require('sharp');
const path = require('path');
const dir = __dirname;

async function grad(name, w, h, stops, vertical = false) {
  const coords = vertical ? 'x1="0%" y1="0%" x2="0%" y2="100%"' : 'x1="0%" y1="0%" x2="100%" y2="0%"';
  const stopXml = stops.map(([off, c]) => `<stop offset="${off}%" stop-color="${c}"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" ${coords}>${stopXml}</linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`;
  await sharp(Buffer.from(svg)).png().toFile(path.join(dir, name));
  console.log('created', name);
}

(async () => {
  await grad('topbar.png', 1440, 8, [[0, '#9E0B22'], [55, '#C8102E'], [100, '#E8352C']]);
  await grad('header-bar.png', 10, 60, [[0, '#E8352C'], [100, '#9E0B22']], true);
  await grad('impact-bg.png', 1320, 90, [[0, '#9E0B22'], [60, '#C8102E'], [100, '#E8352C']]);
})();
