// An error that carries the HTTP status code the API should answer with.
export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'AppError';
    this.status = status;
  }
}

export const badRequest = message => new AppError(400, message);
export const notFound = message => new AppError(404, message);
export const conflict = message => new AppError(409, message);

// Map PostgreSQL error codes to friendly API errors.
const PG_ERRORS = {
  '23505': [409, 'A record with the same details already exists.'],
  '23503': [400, 'A referenced record (group, room or panelist) does not exist.'],
  '23514': [400, 'The data breaks a validation rule (check times and numbers).'],
  '22007': [400, 'Invalid date or time value.'],
  '22P02': [400, 'Invalid input value.']
};

export function toHttpError(error) {
  if (error instanceof AppError) return error;
  if (error?.type === 'entity.parse.failed') return badRequest('Request body must be valid JSON.');
  const mapped = PG_ERRORS[error?.code];
  if (mapped) return new AppError(mapped[0], mapped[1]);
  return new AppError(500, 'Internal server error.');
}
