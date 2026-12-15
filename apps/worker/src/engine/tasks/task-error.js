/** A problem with the job's input. Retrying cannot fix it. */
export class TaskError extends Error {
  code;

  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
