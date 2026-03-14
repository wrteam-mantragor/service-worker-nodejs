const sharp = require('sharp');
const path = require('path');

module.exports = async function (data, reportProgress) {
  reportProgress('Applying watermark...');

  const { filepath, filename, baseUploadsDir, text, fontSize, opacity } = data;

  const image = sharp(filepath);
  const metadata = await image.metadata();

  const svgText = `
    <svg width="${metadata.width}" height="${metadata.height}">
      <style>
        .watermark {
          fill: rgba(255, 255, 255, ${opacity});
          font-size: ${fontSize}px;
          font-family: sans-serif;
          font-weight: bold;
        }
      </style>
      <text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle"
            class="watermark"
            transform="rotate(-30, ${metadata.width / 2}, ${metadata.height / 2})">
        ${text}
      </text>
    </svg>`;

  const outputPath = path.join(baseUploadsDir, 'watermarked', filename);

  await sharp(filepath)
    .composite([{ input: Buffer.from(svgText), gravity: 'center' }])
    .toFile(outputPath);

  return { outputPath, url: `/images/watermarked/${filename}` };
};
