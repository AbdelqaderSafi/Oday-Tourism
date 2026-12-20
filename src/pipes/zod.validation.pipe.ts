import {
  PipeTransform,
  ArgumentMetadata,
  BadRequestException,
} from '@nestjs/common';
import { ZodError, ZodType } from 'zod';

type ZodValidationPipeOptions = {
  // true: `message` lists every issue ("price: ...") so a client that only
  // shows `message` can tell the admin which field is wrong.
  detailedMessage?: boolean;
};

export class ZodValidationPipe<T> implements PipeTransform {
  constructor(
    private schema: ZodType<T>,
    private options: ZodValidationPipeOptions = {},
  ) {}

  transform(value: T, _metadata: ArgumentMetadata) {
    try {
      return this.schema.parse(value);
    } catch (error) {
      if (error instanceof ZodError) {
        const errors = error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        }));
        // نرجّع 400 برسالة واضحة بدل 500 لأن الخطأ من بيانات الطلب
        throw new BadRequestException({
          message: this.options.detailedMessage
            ? errors.map((e) =>
                e.field ? `${e.field}: ${e.message}` : e.message,
              )
            : 'بيانات الطلب غير صالحة',
          errors,
        });
      }
      throw error;
    }
  }
}
