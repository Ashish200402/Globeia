export type HttpErrorStatus = 400 | 404 | 409;

/**
 * Base class for expected domain/application errors mapped cleanly to HTTP responses.
 * Concrete subclasses express intent unambiguously (400, 404, 409).
 */
export class ServiceError extends Error {
  public readonly status: HttpErrorStatus;

  constructor(status: HttpErrorStatus, message: string) {
    super(message);
    this.name = new.target.name;
    this.status = status;
  }
}

export class ValidationError extends ServiceError {
  constructor(message: string) {
    super(400, message);
  }
}

export class NotFoundError extends ServiceError {
  constructor(message: string) {
    super(404, message);
  }
}

export class ConflictError extends ServiceError {
  constructor(message: string) {
    super(409, message);
  }
}
