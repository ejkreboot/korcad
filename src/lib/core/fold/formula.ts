/**
 * Arithmetic written in a template: numbers, named values, `+ - * /`,
 * brackets, and `min` and `max`. It is read rather than run, so a template
 * from someone else can be opened without trusting it.
 */
export type Formula = string | number;

export type Scope = Readonly<Record<string, number>>;

type Reader = { readonly text: string; at: number; readonly scope: Scope };

const skip = (r: Reader) => {
	while (r.text[r.at] === ' ') r.at++;
};

function take(r: Reader, symbol: string): boolean {
	skip(r);
	if (r.text[r.at] !== symbol) return false;
	r.at++;
	return true;
}

function expect(r: Reader, symbol: string): void {
	if (!take(r, symbol)) throw new Error(`"${r.text}" needs a "${symbol}"`);
}

function sum(r: Reader): number {
	let value = product(r);
	for (;;) {
		if (take(r, '+')) value += product(r);
		else if (take(r, '-')) value -= product(r);
		else return value;
	}
}

function product(r: Reader): number {
	let value = term(r);
	for (;;) {
		if (take(r, '*')) value *= term(r);
		else if (take(r, '/')) value /= term(r);
		else return value;
	}
}

function term(r: Reader): number {
	if (take(r, '-')) return -term(r);
	if (take(r, '(')) {
		const value = sum(r);
		expect(r, ')');
		return value;
	}
	skip(r);
	const rest = r.text.slice(r.at);
	const number = /^(\d+(\.\d+)?|\.\d+)/.exec(rest)?.[0];
	if (number) {
		r.at += number.length;
		return Number(number);
	}
	const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)?.[0];
	if (!name) throw new Error(`"${r.text}" cannot be read past "${rest}"`);
	r.at += name.length;
	if ((name === 'min' || name === 'max') && take(r, '(')) {
		const values = [sum(r)];
		while (take(r, ',')) values.push(sum(r));
		expect(r, ')');
		return Math[name](...values);
	}
	const value = Object.hasOwn(r.scope, name) ? r.scope[name] : undefined;
	if (value === undefined) throw new Error(`"${r.text}" names ${name}, which is not a value here`);
	return value;
}

/** What a formula comes to. Throws with a message for whoever wrote it. */
export function evaluate(formula: Formula, scope: Scope): number {
	if (typeof formula === 'number') return formula;
	const reader: Reader = { text: formula, at: 0, scope };
	const value = sum(reader);
	skip(reader);
	if (reader.at < formula.length) {
		throw new Error(`"${formula}" cannot be read past "${formula.slice(reader.at)}"`);
	}
	if (!Number.isFinite(value)) throw new Error(`"${formula}" does not come to a number`);
	return value;
}
