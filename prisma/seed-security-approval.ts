// Brings nationality_pricing / airline_pricing in line with the lists the
// frontend used before the catalog existed (catalog/default-catalog.ts).
//
//   npm run seed:security-approval            dry run: prints what would change
//   npm run seed:security-approval -- --apply  writes the changes
//   add --overwrite-names to replace names that differ from the list
//
// Never changes a stored price, and never revives a soft-deleted record.
// Missing airlines are created at price 0. A missing nationality is created
// only when its default prices are filled in default-catalog.ts; otherwise it
// is listed so the prices can be copied from the frontend's airport-config.ts.
import 'dotenv/config';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from 'generated/prisma/client';
import {
  DEFAULT_AIRLINES,
  DEFAULT_NATIONALITIES,
} from 'src/modules/security-approval/catalog/default-catalog';

const apply = process.argv.includes('--apply');
const overwriteNames = process.argv.includes('--overwrite-names');

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is missing');

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(url) });

// Rows created in one run get increasing created_at so the catalog keeps the
// list order.
const base = Date.now();
const createdAt = (i: number) => new Date(base + i);

async function main() {
  console.log(
    `${apply ? 'APPLY' : 'DRY RUN'} on ${new URL(url).hostname}${overwriteNames ? ' (overwrite names)' : ''}`,
  );
  const needsPrice: string[] = [];
  let changes = 0;

  const nationalities = await prisma.nationalityPricing.findMany();
  const natByKey = new Map(nationalities.map((r) => [r.nationality, r]));

  for (const [i, def] of DEFAULT_NATIONALITIES.entries()) {
    const row = natByKey.get(def.key);
    if (!row) {
      if (def.default_price_24h === null || def.default_price_72h === null) {
        needsPrice.push(def.key);
        continue;
      }
      changes++;
      console.log(
        `+ nationality ${def.key} (${def.default_price_24h} / ${def.default_price_72h})`,
      );
      if (apply) {
        await prisma.nationalityPricing.create({
          data: {
            nationality: def.key,
            name_ar: def.name_ar,
            name_en: def.name_en,
            price_24h: def.default_price_24h,
            price_72h: def.default_price_72h,
            created_at: createdAt(i),
          },
        });
      }
      continue;
    }
    const placeholder = row.name_ar === row.nationality;
    if (
      (placeholder || overwriteNames) &&
      (row.name_ar !== def.name_ar || row.name_en !== def.name_en)
    ) {
      changes++;
      console.log(
        `~ nationality ${def.key} names -> ${def.name_ar} / ${def.name_en}`,
      );
      if (apply) {
        await prisma.nationalityPricing.update({
          where: { id: row.id },
          data: { name_ar: def.name_ar, name_en: def.name_en },
        });
      }
    }
  }

  const airlines = await prisma.airlinePricing.findMany();
  const airByKey = new Map(airlines.map((r) => [r.airline, r]));

  for (const [i, def] of DEFAULT_AIRLINES.entries()) {
    const row = airByKey.get(def.key);
    if (!row) {
      changes++;
      console.log(`+ airline ${def.key} (price 0)`);
      if (apply) {
        await prisma.airlinePricing.create({
          data: {
            airline: def.key,
            name_ar: def.name_ar,
            name_en: def.name_en,
            price: '0',
            created_at: createdAt(i),
          },
        });
      }
      continue;
    }
    const placeholder = row.name_ar === row.airline;
    if (
      (placeholder || overwriteNames) &&
      (row.name_ar !== def.name_ar || row.name_en !== def.name_en)
    ) {
      changes++;
      console.log(
        `~ airline ${def.key} names -> ${def.name_ar} / ${def.name_en}`,
      );
      if (apply) {
        await prisma.airlinePricing.update({
          where: { id: row.id },
          data: { name_ar: def.name_ar, name_en: def.name_en },
        });
      }
    }
  }

  console.log(`${changes} change(s)${apply ? ' written' : ' planned'}.`);
  if (needsPrice.length) {
    console.log(
      `Not created, default prices missing in default-catalog.ts: ${needsPrice.join(', ')}`,
    );
    process.exitCode = 2;
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
