import { HttpException } from '@nestjs/common';
import { groupHotelUploads, resolveOptionPhotos } from './option-photos';

const file = (fieldname: string, size = 1024) =>
  ({ fieldname, size, fileId: `file-${fieldname}` }) as Express.Multer.File;

function rejection(action: () => unknown) {
  try {
    action();
  } catch (error) {
    return (error as HttpException).getResponse();
  }
  throw new Error('expected a rejection');
}

describe('groupHotelUploads', () => {
  it('separates hotel images from room and upgrade photos', () => {
    const uploads = groupHotelUploads([
      file('mainImages'),
      file('subImages'),
      file('roomPhotos[0][1]'),
      file('addonPhotos[0][0]'),
    ]);
    expect(uploads.mainImages).toHaveLength(1);
    expect(uploads.subImages).toHaveLength(1);
    expect([...uploads.optionPhotos.keys()]).toEqual([
      'roomPhotos[0][1]',
      'addonPhotos[0][0]',
    ]);
  });

  it('rejects unknown fields, a reused photo field and oversized hotel images', () => {
    expect(rejection(() => groupHotelUploads([file('avatar')]))).toMatchObject({
      code: 'INVALID_INPUT',
      field: 'avatar',
    });
    expect(
      rejection(() =>
        groupHotelUploads([file('roomPhotos[0][0]'), file('roomPhotos[0][0]')]),
      ),
    ).toMatchObject({ field: 'roomPhotos[0][0]' });
    expect(
      rejection(() => groupHotelUploads([file('mainImages', 3 * 1024 * 1024)])),
    ).toMatchObject({ field: 'mainImages' });
  });
});

describe('resolveOptionPhotos', () => {
  it('resolves retained assets and uploads in order, leaving omitted galleries alone', () => {
    const uploads = groupHotelUploads([
      file('roomPhotos[0][1]'),
      file('addonPhotos[1][0]'),
    ]);
    const photos = resolveOptionPhotos(
      {
        rooms: [
          {
            photo_order: [
              { asset_id: 'room-asset-9' },
              { upload_field: 'roomPhotos[0][1]' },
            ],
          },
        ],
        addons: [{}, { photo_order: [{ upload_field: 'addonPhotos[1][0]' }] }],
      },
      uploads,
    );
    expect(photos.rooms[0]).toEqual([
      { assetId: 'room-asset-9' },
      { file: uploads.optionPhotos.get('roomPhotos[0][1]') },
    ]);
    expect(photos.addons[0]).toBeUndefined();
    expect(photos.addons[1]).toHaveLength(1);
  });

  it('keeps an empty list so the gallery is cleared', () => {
    const photos = resolveOptionPhotos(
      { rooms: [{ photo_order: [] }] },
      groupHotelUploads([]),
    );
    expect(photos.rooms[0]).toEqual([]);
  });

  it('rejects a reference to another row, position or owner', () => {
    const uploads = groupHotelUploads([file('roomPhotos[0][0]')]);
    expect(
      rejection(() =>
        resolveOptionPhotos(
          { addons: [{ photo_order: [{ upload_field: 'roomPhotos[0][0]' }] }] },
          uploads,
        ),
      ),
    ).toMatchObject({ code: 'INVALID_INPUT', field: 'addons.0.photo_order.0' });
    expect(
      rejection(() =>
        resolveOptionPhotos(
          {
            rooms: [
              {
                photo_order: [
                  { upload_field: 'roomPhotos[0][0]' },
                  { upload_field: 'roomPhotos[0][0]' },
                ],
              },
            ],
          },
          uploads,
        ),
      ),
    ).toMatchObject({ field: 'rooms.0.photo_order.1' });
  });

  it('rejects a missing file and a file nobody references', () => {
    expect(
      rejection(() =>
        resolveOptionPhotos(
          { rooms: [{ photo_order: [{ upload_field: 'roomPhotos[0][0]' }] }] },
          groupHotelUploads([]),
        ),
      ),
    ).toMatchObject({ field: 'rooms.0.photo_order.0' });
    expect(
      rejection(() =>
        resolveOptionPhotos(
          { rooms: [{}] },
          groupHotelUploads([file('roomPhotos[0][0]')]),
        ),
      ),
    ).toMatchObject({ field: 'roomPhotos[0][0]' });
  });
});
