import type { ImagePayload } from '@taskflow/validation';
import sharp from 'sharp';
import { PermanentError } from '../engine/errors.ts';
import type { JobHandler } from '../engine/types.ts';

// About 50 megapixels. Stops a small file that unpacks into a huge image.
const MAX_INPUT_PIXELS = 50_000_000;

/** sharp already works on native threads, so this does not block the main thread. */
export const imageHandler: JobHandler<ImagePayload> = {
  async execute({ fileId, width, height, fit, format }, ctx) {
    const input = await ctx.loadFile(fileId);
    await ctx.log(`Resizing ${input.fileName} (${input.sizeBytes} bytes)`);
    ctx.signal.throwIfAborted();
    const result = await sharp(input.data, { limitInputPixels: MAX_INPUT_PIXELS })
      // Applies the camera's rotation flag, which the output no longer carries.
      .rotate()
      .resize({ width, height, fit })
      .toFormat(format)
      .toBuffer({ resolveWithObject: true })
      .catch(() => {
        throw new PermanentError('INVALID_IMAGE', 'The image could not be read. It may be damaged or too large.');
      });
    const baseName = input.fileName.replace(/\.[^.]*$/, '') || 'image';
    return {
      output: { width: result.info.width, height: result.info.height, format, sizeBytes: result.info.size },
      file: { fileName: `${baseName}-${result.info.width}x${result.info.height}.${format}`, contentType: `image/${format}`, data: result.data },
    };
  },
};
