const sharp = require('sharp');
const path = require('path');

module.exports = async function (data, reportProgress) {
  const { filepath, filename, baseUploadsDir, variant } = data;

  reportProgress(`Compressing ${variant.name} quality...`);

  const outputPath = path.join(baseUploadsDir, variant.name, filename);

  await sharp(filepath)
    .resize({ width: variant.maxWidth, withoutEnlargement: true })
    .jpeg({ quality: variant.quality })
    .toFile(outputPath);

  return { variant: variant.name, outputPath };
};
