/** Error de regla de negocio. El mensaje va en español porque lo lee el operario. */
export class DomainError extends Error {
  constructor(
    readonly code:
      | 'EVENT_NOT_ON_SALE'
      | 'RATE_UNAVAILABLE'
      | 'SOLD_OUT'
      | 'DOCUMENT_LIMIT'
      | 'IDENTITY_CONFLICT'
      | 'PAYMENT_MISMATCH'
      | 'NO_OPEN_SHIFT'
      | 'NO_SIGNING_KEY'
      | 'INVALID_REQUEST'
      | 'NOT_SUPPORTED'
      | 'SHIFT_ALREADY_OPEN'
      | 'NOT_FOUND'
      | 'FORBIDDEN'
      | 'UNAUTHENTICATED'
      | 'DEVICE_PROOF'
      | 'DEVICE_REQUIRED'
      | 'TICKET_ALREADY_USED'
      | 'TICKET_VOID'
      | 'CAPACITY_EXCEEDED'
      | 'DUPLICATE'
      | 'PRINTER_NOT_CONFIGURED'
      | 'PRINTER_UNAVAILABLE',
    message: string,
  ) {
    super(message);
  }
}
