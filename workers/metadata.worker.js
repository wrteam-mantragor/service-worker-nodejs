const sharp = require('sharp');

module.exports = async function (data, reportProgress) {
  reportProgress('Extracting metadata...');

  const metadata = await sharp(data.filepath).metadata();

  return {
    width: metadata.width,
    height: metadata.height,
    format: metadata.format,
    space: metadata.space,
    channels: metadata.channels,
    size: metadata.size,
    hasAlpha: metadata.hasAlpha,
    dpi: metadata.density || null,
  };
};
