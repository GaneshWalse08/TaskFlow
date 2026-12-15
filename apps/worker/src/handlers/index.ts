import type { PrismaClient } from '@taskflow/database';
import type { JobHandlers } from '../engine/types.ts';
import { csvHandler, pdfHandler, transformHandler } from './data.ts';
import { demoHandler } from './demo.ts';
import { emailHandler, simulatedEmailProvider } from './email.ts';
import { httpHandler } from './http.ts';
import { imageHandler } from './image.ts';

/** Every job type must have an entry, or this does not compile. */
export function createHandlers(prisma: PrismaClient): JobHandlers {
  return {
    EMAIL_SIMULATION: emailHandler(simulatedEmailProvider(prisma)),
    PDF_REPORT: pdfHandler,
    IMAGE_RESIZE: imageHandler,
    CSV_PROCESSING: csvHandler,
    DATA_TRANSFORM: transformHandler,
    HTTP_REQUEST: httpHandler(),
    DEMO_TASK: demoHandler,
  };
}
