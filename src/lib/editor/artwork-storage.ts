import { readArtworks, type Artwork } from '$lib/core/design/art.js';

/**
 * Pictures kept in the browser's own database, which takes files of a size its
 * `localStorage` does not. Nothing here leaves the browser. One that has no
 * database, or will not use it, keeps nothing and says so.
 */

const DATABASE = 'korcad';
const STORE = 'artwork';

function open(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DATABASE, 1);
		request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('The database did not open'));
		request.onblocked = () => reject(new Error('The database is in use'));
	});
}

/** Runs `work` in one transaction, and resolves with what it asked for once that is safely done. */
async function within<T>(
	mode: IDBTransactionMode,
	work: (store: IDBObjectStore) => IDBRequest<T> | null
): Promise<T | null> {
	const database = await open();
	try {
		return await new Promise<T | null>((resolve, reject) => {
			const transaction = database.transaction(STORE, mode);
			const request = work(transaction.objectStore(STORE));
			transaction.oncomplete = () => resolve(request ? request.result : null);
			transaction.onerror = transaction.onabort = () =>
				reject(transaction.error ?? new Error('The database did not keep it'));
		});
	} finally {
		database.close();
	}
}

/** Keeps pictures, and says whether the browser did. */
export async function keepArtwork(artworks: readonly Artwork[]): Promise<boolean> {
	try {
		await within('readwrite', (store) => {
			artworks.forEach((artwork) => store.put(artwork));
			return null;
		});
		return true;
	} catch {
		return false;
	}
}

export async function loadArtwork(): Promise<Artwork[]> {
	try {
		return readArtworks(await within<unknown[]>('readonly', (store) => store.getAll()));
	} catch {
		return [];
	}
}

export async function forgetArtwork(ids: readonly string[]): Promise<void> {
	if (!ids.length) return;
	try {
		await within('readwrite', (store) => {
			ids.forEach((id) => store.delete(id));
			return null;
		});
	} catch {
		// What is not forgotten now is tried again on the next visit.
	}
}
