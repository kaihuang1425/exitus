import { detectWalls, downscale, toGrey } from '@exitus/imaging';

export const MAX_SIDE = 2400;
export const MAX_BYTES = 10 * 1024 * 1024;

export interface LoadedPlan {
  grey: Uint8Array;
  w: number;
  h: number;
  /** How many original pixels one working pixel covers (for samples with a known scale). */
  factor: number;
  note?: string;
  /** No drawing behind it (a saved or exported model opened for editing). */
  blank?: boolean;
}

function greyFromCanvas(c: HTMLCanvasElement | OffscreenCanvas, w: number, h: number) {
  const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  return toGrey(ctx.getImageData(0, 0, w, h).data, w, h);
}

async function fromBitmap(bmp: ImageBitmap): Promise<LoadedPlan> {
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, bmp.width, bmp.height);
  ctx.drawImage(bmp, 0, 0);
  const grey = greyFromCanvas(c, bmp.width, bmp.height);
  const d = downscale(grey, bmp.width, bmp.height, MAX_SIDE);
  return { grey: d.grey, w: d.w, h: d.h, factor: d.factor };
}

async function fromPdf(buf: ArrayBuffer): Promise<LoadedPlan> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  const page = await doc.getPage(1);
  const viewport = page.getViewport({ scale: 200 / 72 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  const grey = greyFromCanvas(canvas, canvas.width, canvas.height);
  const d = downscale(grey, canvas.width, canvas.height, MAX_SIDE);
  return { grey: d.grey, w: d.w, h: d.h, factor: d.factor, note: doc.numPages > 1 ? `Using page 1 of ${doc.numPages}.` : undefined };
}

export async function loadPlanFile(file: File): Promise<LoadedPlan> {
  if (file.size > MAX_BYTES) throw new Error(`That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is 10 MB.`);
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const isImg = /^image\/(png|jpeg)$/.test(file.type) || /\.(png|jpe?g)$/i.test(file.name);
  if (!isPdf && !isImg) throw new Error('Use a PNG, JPEG or PDF floor plan.');
  try {
    if (isPdf) return await fromPdf(await file.arrayBuffer());
    return await fromBitmap(await createImageBitmap(file));
  } catch (e) {
    throw new Error(`Couldn’t read that file (${e instanceof Error ? e.message : 'unknown error'}).`);
  }
}

export async function loadPlanUrl(url: string): Promise<LoadedPlan> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn’t fetch ${url}`);
  return fromBitmap(await createImageBitmap(await res.blob()));
}

export function detect(plan: LoadedPlan, threshold?: number, invert = false) {
  return detectWalls(plan.grey, plan.w, plan.h, { threshold, invert });
}
