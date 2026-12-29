import { ArgumentsHost, Catch } from '@nestjs/common';
import type { Response } from 'express';
import { AvailabilityExceptionFilter } from 'src/modules/hotel-availability/util/availability-exception.filter';

// Same error body as the availability routes ({ statusCode, code, message, field? }), never cached:
// the no-store rule covers errors raised by the guards too.
@Catch()
export class ApprovalRequestFilter extends AvailabilityExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    host
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Cache-Control', 'no-store');
    super.catch(exception, host);
  }
}
