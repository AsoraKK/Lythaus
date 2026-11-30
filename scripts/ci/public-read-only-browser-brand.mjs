import assert from 'node:assert/strict';
import sharp from 'sharp';
import { staticBrandReference } from '../../apps/marketing-site/tests/static-brand-reference.mjs';
import { artworkFidelity } from '../tests/brand-artwork-pixels.mjs';

async function pixels(png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

export async function observePublicHeaderSymbol(page) {
  const symbol = page.getByRole('banner').getByRole('link', { name: 'Lythaus home' }).locator('svg.approved-brand-art');
  const bounds = await symbol.boundingBox();
  const viewport = page.viewportSize();
  assert.ok(bounds && bounds.width > 0 && bounds.height > 0 && bounds.x >= 0 && bounds.y >= 0
    && bounds.x + bounds.width <= viewport.width && bounds.y + bounds.height <= viewport.height,
  'The header symbol must be visible within the viewport');
  const fills = await symbol.locator('path').evaluateAll(paths => [...new Set(paths.map(path => getComputedStyle(path).fill))]);
  assert.deepEqual(fills, ['rgb(245, 243, 238)'], 'The symbol uses the approved foreground colour');
  const clip = { x: Math.floor(bounds.x), y: Math.floor(bounds.y),
    width: Math.ceil(bounds.x + bounds.width) - Math.floor(bounds.x),
    height: Math.ceil(bounds.y + bounds.height) - Math.floor(bounds.y) };
  const actual = await pixels(await page.screenshot({ clip }));
  const expected = await pixels(await staticBrandReference(page, 'symbol', bounds, clip));
  return artworkFidelity(actual, expected, [36, 35, 33]);
}
