/** An error with an HTTP status and a stable code the apps can react to. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }
}

export const badRequest = (message: string, details?: Record<string, unknown>) => new ApiError(400, 'bad_request', message, details)
export const notFound = (message = 'Not found') => new ApiError(404, 'not_found', message)
export const conflict = (code: string, message: string, details?: Record<string, unknown>) => new ApiError(409, code, message, details)
