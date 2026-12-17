import {
	ARTWORK_TYPES,
	type Art,
	type ArtFont,
	type Artwork,
	type ArtPattern
} from '$lib/core/design/art.js';

/**
 * Draws art on a canvas, once for every view of it: the plan shows the same
 * drawing that the 3D preview lays on the board, so the two cannot differ.
 */

/** How many pixels a drawing's longer side is, and the most a picture is kept at. */
const DRAWN = 1024;
const KEPT = 2048;
/** The largest file that is worth reading. */
const MAX_FILE = 30_000_000;

const FONTS: Readonly<Record<ArtFont, string>> = {
	sans: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
	serif: 'Georgia, "Times New Roman", serif',
	rounded: 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", Nunito, system-ui, sans-serif',
	mono: 'ui-monospace, "Courier New", Courier, monospace'
};

/** Board or paper left round a sticker's contents, as a share of its shorter side. */
const INSET = { rectangle: 0.1, rounded: 0.12, round: 0.18 } as const;

type Context = CanvasRenderingContext2D;

function canvasOf(width: number, height: number): [HTMLCanvasElement, Context] {
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(width));
	canvas.height = Math.max(1, Math.round(height));
	const context = canvas.getContext('2d');
	if (!context) throw new Error('This browser cannot draw artwork.');
	return [canvas, context];
}

export function loadPicture(data: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () => reject(new Error('The picture could not be read.'));
		image.src = data;
	});
}

/** The largest box of a proportion that goes in another, in the middle of it. */
function contain(aspect: number, x: number, y: number, w: number, h: number) {
	const width = Math.min(w, h * aspect);
	const height = width / aspect;
	return { x: x + (w - width) / 2, y: y + (h - height) / 2, w: width, h: height };
}

/** Leaves only an ink where a picture is dark, as a one-colour press would print it. */
function inOneInk(context: Context, ink: string): void {
	const { width, height } = context.canvas;
	const pixels = context.getImageData(0, 0, width, height);
	const { data } = pixels;
	const part = (at: number) => parseInt(ink.slice(at, at + 2), 16);
	const [red, green, blue] = [part(1), part(3), part(5)];
	for (let i = 0; i < data.length; i += 4) {
		const light = (data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114) / 255;
		data[i] = red;
		data[i + 1] = green;
		data[i + 2] = blue;
		data[i + 3] = Math.round(data[i + 3]! * (1 - light));
	}
	context.putImageData(pixels, 0, 0);
}

function drawText(
	context: Context,
	{ text, color, font, bold }: Extract<Art['source'], { kind: 'text' }>,
	x: number,
	y: number,
	w: number,
	h: number
): void {
	const lines = text.split('\n');
	const set = (size: number) => (context.font = `${bold ? 700 : 400} ${size}px ${FONTS[font]}`);
	// As big as goes in the box both ways.
	set(100);
	const widest = Math.max(1, ...lines.map((line) => context.measureText(line).width));
	const size = Math.min((w / widest) * 100, h / (lines.length * 1.2));
	set(size);
	context.fillStyle = color;
	context.textAlign = 'center';
	context.textBaseline = 'middle';
	const step = size * 1.2;
	lines.forEach((line, index) =>
		context.fillText(line, x + w / 2, y + h / 2 + (index - (lines.length - 1) / 2) * step)
	);
}

/** One tile of a pattern, drawn so that it meets itself on every side. */
function drawPattern(context: Context, pattern: ArtPattern, color: string, w: number, h: number) {
	context.fillStyle = context.strokeStyle = color;
	const dot = (x: number, y: number) => {
		context.beginPath();
		context.arc(x, y, Math.min(w, h) * 0.13, 0, Math.PI * 2);
		context.fill();
	};
	switch (pattern) {
		case 'solid':
			context.fillRect(0, 0, w, h);
			return;
		case 'stripes':
			// Corner to corner, with the neighbouring stripes that cross the other two corners.
			context.lineWidth = Math.min(w, h) * 0.28;
			for (const by of [-1, 0, 1]) {
				context.beginPath();
				context.moveTo(by * w - w, h * 2);
				context.lineTo(by * w + w * 2, -h);
				context.stroke();
			}
			return;
		case 'dots':
			dot(w / 4, h / 4);
			dot((w * 3) / 4, (h * 3) / 4);
			return;
		case 'checks':
			context.fillRect(0, 0, w / 2, h / 2);
			context.fillRect(w / 2, h / 2, w / 2, h / 2);
			return;
		case 'waves':
			context.lineWidth = h * 0.1;
			for (const middle of [0.25, 0.75]) {
				context.beginPath();
				for (let x = -8; x <= w + 8; x += 4) {
					const y = h * middle + Math.sin((x / w) * Math.PI * 2) * h * 0.13;
					if (x === -8) context.moveTo(x, y);
					else context.lineTo(x, y);
				}
				context.stroke();
			}
	}
}

/** Art drawn out, with nothing behind it but its own paper. `picture` is what an image source names. */
export function drawArt(
	{ source, backing, aspect }: Art,
	picture: HTMLImageElement | null
): HTMLCanvasElement {
	const longer = source.kind === 'image' ? KEPT / 1.5 : DRAWN;
	const [canvas, context] = canvasOf(
		aspect >= 1 ? longer : longer * aspect,
		aspect >= 1 ? longer / aspect : longer
	);
	const { width: w, height: h } = canvas;
	let inset = 0;
	if (backing) {
		const border = backing.border ? Math.min(w, h) * 0.02 : 0;
		const radius = backing.shape === 'rounded' ? Math.min(w, h) * 0.12 : Math.min(w, h) * 0.01;
		context.beginPath();
		if (backing.shape === 'round') {
			context.ellipse(w / 2, h / 2, w / 2 - 1, h / 2 - 1, 0, 0, Math.PI * 2);
		} else context.roundRect(1, 1, w - 2, h - 2, radius);
		context.fillStyle = backing.color;
		context.fill();
		if (backing.border) {
			context.save();
			context.clip();
			context.lineWidth = border * 2;
			context.strokeStyle = backing.border;
			context.stroke();
			context.restore();
		}
		// What is on a sticker stops at its edge, however it is cut.
		context.clip();
		inset = Math.min(w, h) * INSET[backing.shape];
	}
	const box = [inset, inset, w - inset * 2, h - inset * 2] as const;
	if (source.kind === 'pattern') {
		drawPattern(context, source.pattern, source.color, w, h);
	} else if (source.kind === 'text') {
		drawText(context, source, ...box);
	} else if (picture) {
		const at = contain(picture.naturalWidth / picture.naturalHeight, ...box);
		if (source.ink) {
			const [layer, ink] = canvasOf(at.w, at.h);
			ink.drawImage(picture, 0, 0, layer.width, layer.height);
			inOneInk(ink, source.ink);
			context.drawImage(layer, at.x, at.y, at.w, at.h);
		} else context.drawImage(picture, at.x, at.y, at.w, at.h);
	}
	return canvas;
}

const asDataUrl = (blob: Blob): Promise<string> =>
	new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(new Error('The file could not be read.'));
		reader.readAsDataURL(blob);
	});

/**
 * A vector drawing with the size it has to be given to be drawn on a canvas,
 * which some browsers will not do for one that only has a `viewBox`.
 */
function sizedSvg(text: string): Blob {
	const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
	if (root.nodeName !== 'svg') throw new Error('That is not an SVG drawing.');
	const sized = ['width', 'height'].every((key) => /^[\d.]+/.test(root.getAttribute(key) ?? ''));
	if (!sized || /%/.test(`${root.getAttribute('width')}${root.getAttribute('height')}`)) {
		const [, , w, h] = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
		root.setAttribute('width', String(w && w > 0 ? w : 300));
		root.setAttribute('height', String(h && h > 0 ? h : 300));
	}
	return new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' });
}

/**
 * Reads a picture file to keep. A photograph bigger than it could ever be seen
 * at is made smaller first. Throws with a message when it is not a picture.
 */
export async function readArtworkFile(file: File): Promise<Artwork> {
	const type = ARTWORK_TYPES.find((item) => item === file.type);
	if (!type) throw new Error(`${file.name} is not a PNG, JPEG, WebP, or SVG picture.`);
	if (file.size > MAX_FILE) throw new Error(`${file.name} is too big. Use one under 30 MB.`);
	const vector = type === 'image/svg+xml';
	const original = await asDataUrl(vector ? sizedSvg(await file.text()) : file);
	const image = await loadPicture(original).catch(() => {
		throw new Error(`${file.name} could not be read as a picture.`);
	});
	const { naturalWidth: width, naturalHeight: height } = image;
	if (!(width > 0 && height > 0)) throw new Error(`${file.name} is empty.`);
	const artwork = {
		id: crypto.randomUUID(),
		name: file.name.replace(/\.[^.]+$/, '') || 'Artwork'
	};
	const factor = vector ? 1 : Math.min(1, KEPT / Math.max(width, height));
	if (factor === 1) return { ...artwork, width, height, data: original };
	const [canvas, context] = canvasOf(width * factor, height * factor);
	context.drawImage(image, 0, 0, canvas.width, canvas.height);
	const data = canvas.toDataURL(type === 'image/jpeg' ? type : 'image/png', 0.9);
	return { ...artwork, width: canvas.width, height: canvas.height, data };
}
