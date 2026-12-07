import { detectImageType, OPTION_PHOTO_FIELD } from './image-type';

describe('detectImageType', () => {
  it('recognises JPEG, PNG and WebP by their signatures', () => {
    expect(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe(
      'image/jpeg',
    );
    expect(
      detectImageType(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]),
      ),
    ).toBe('image/png');
    expect(
      detectImageType(
        Buffer.concat([
          Buffer.from('RIFF'),
          Buffer.alloc(4),
          Buffer.from('WEBPVP8 '),
        ]),
      ),
    ).toBe('image/webp');
  });

  it('rejects other content whatever its name or declared type', () => {
    expect(detectImageType(Buffer.from('GIF89a'))).toBeNull();
    expect(detectImageType(Buffer.from('<svg xmlns="..."/>'))).toBeNull();
    expect(detectImageType(Buffer.from('RIFF....WAVE'))).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });
});

describe('OPTION_PHOTO_FIELD', () => {
  it('matches only row and position indexed photo fields', () => {
    expect(OPTION_PHOTO_FIELD.test('roomPhotos[0][1]')).toBe(true);
    expect(OPTION_PHOTO_FIELD.test('addonPhotos[12][0]')).toBe(true);
    expect(OPTION_PHOTO_FIELD.test('roomPhotos[0]')).toBe(false);
    expect(OPTION_PHOTO_FIELD.test('mainImages')).toBe(false);
    expect(OPTION_PHOTO_FIELD.test('roomPhotos[a][1]')).toBe(false);
  });
});
