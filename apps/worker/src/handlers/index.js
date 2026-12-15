import { csvHandler, pdfHandler, transformHandler } from './data.js';
import { demoHandler } from './demo.js';
import { emailHandler, simulatedEmailProvider } from './email.js';
import { httpHandler } from './http.js';
import { imageHandler } from './image.js';

/** Every job type must have an entry, or this does not compile. */
export function createHandlers(prisma) {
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
