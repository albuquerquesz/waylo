/**
 * Map-like cache of strings bounded by their total size, evicting the least
 * recently used entries first. Entries larger than the whole budget are not
 * stored (the caller still gets the value from its own computation).
 */
export class ByteLruCache {
	private readonly entries = new Map<string, string>();
	private bytes = 0;

	constructor(private readonly maxBytes: number) {}

	get size(): number {
		return this.entries.size;
	}

	get totalBytes(): number {
		return this.bytes;
	}

	get(key: string): string | undefined {
		const value = this.entries.get(key);
		if (value === undefined) return undefined;
		// Refresh recency.
		this.entries.delete(key);
		this.entries.set(key, value);
		return value;
	}

	set(key: string, value: string): void {
		const previous = this.entries.get(key);
		if (previous !== undefined) {
			this.bytes -= previous.length * 2;
			this.entries.delete(key);
		}
		const cost = value.length * 2; // UTF-16 worst case in the JS heap
		if (cost > this.maxBytes) return;
		this.entries.set(key, value);
		this.bytes += cost;
		while (this.bytes > this.maxBytes) {
			const oldest = this.entries.keys().next();
			if (oldest.done) break;
			this.bytes -= (this.entries.get(oldest.value)?.length ?? 0) * 2;
			this.entries.delete(oldest.value);
		}
	}

	clear(): void {
		this.entries.clear();
		this.bytes = 0;
	}
}
