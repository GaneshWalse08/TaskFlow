import { idParamSchema } from '@taskflow/validation';
import express, { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../../context.ts';
import { currentUser } from '../../middleware/authenticate.ts';
import { AppError } from '../../utils/errors.ts';
import { validate } from '../../utils/validate.ts';
import { createFilesService, UPLOAD_TYPES } from './files.service.ts';

const uploadQuerySchema = z.strictObject({
  name: z.string().trim().min(1).max(200).regex(/^[^/\\\p{Cc}]+$/u, 'Must not contain slashes or control characters'),
});

export function fileRoutes(ctx: AppContext): Router {
  const service = createFilesService(ctx);
  const router = Router();

  // The request body is the raw file, so no multipart parser is needed.
  router.post('/files', express.raw({ type: UPLOAD_TYPES, limit: ctx.config.MAX_FILE_BYTES }), async (req, res) => {
    const contentType = req.is(UPLOAD_TYPES);
    if (!contentType || !Buffer.isBuffer(req.body)) {
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', `Send the file as the request body with one of: ${UPLOAD_TYPES.join(', ')}`);
    }
    const { name } = validate(uploadQuerySchema, req.query);
    res.status(201).json({ data: await service.upload(currentUser(req).id, name, contentType, req.body) });
  });

  router.get('/artifacts/:id', async (req, res) => {
    const { id } = validate(idParamSchema, req.params);
    const file = await service.get(currentUser(req).id, id);
    // Always a download, so uploaded content can never run as a page on this origin.
    res.attachment(file.fileName);
    res.type(file.contentType).send(Buffer.from(file.data));
  });

  router.delete('/artifacts/:id', async (req, res) => {
    await service.remove(currentUser(req).id, validate(idParamSchema, req.params).id);
    res.status(204).end();
  });

  return router;
}
