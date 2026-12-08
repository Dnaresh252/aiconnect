// Unit tests of the helpers every wire protocol shares: the error type of a status, a user's content, a tool
// call's arguments, the tool a result answers and a file attached as a `data:` URL.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeBase64Text } from '../chatContent.ts';
import { WalletRequestError } from '../walletProvider.ts';
import { errorType, filePart, parseToolArguments, toolNameOf, userContent } from './wireProtocol.ts';

const PDF_URL = 'data:application/pdf;base64,JVBERi0';

// The error a helper throws is the wallet's own, with a status of 400 and a message naming what failed.
const badRequest = (message: RegExp) => (error: unknown): boolean => {
  assert.ok(error instanceof WalletRequestError);
  assert.equal(error.status, 400);
  assert.match(error.message, message);
  return true;
};

test('a status is named by the error type OpenAI and Anthropic give it, and any other one is an api_error', () => {
  assert.equal(errorType(400), 'invalid_request_error');
  assert.equal(errorType(401), 'authentication_error');
  assert.equal(errorType(403), 'permission_error');
  assert.equal(errorType(404), 'not_found_error');
  assert.equal(errorType(429), 'rate_limit_error');
  for (const status of [402, 413, 500, 502, 503]) {
    assert.equal(errorType(status), 'api_error', String(status));
  }
});

test('a single text stays a string, and an image, a file or several parts stay parts', () => {
  assert.equal(userContent([{ type: 'text', text: 'hi' }]), 'hi');
  const image = [{ type: 'image' as const, url: 'data:image/png;base64,iVBOR' }];
  assert.equal(userContent(image), image);
  const file = [{ type: 'file' as const, url: PDF_URL, name: 'a.pdf' }];
  assert.equal(userContent(file), file);
  const texts = [{ type: 'text' as const, text: 'a' }, { type: 'text' as const, text: 'b' }];
  assert.equal(userContent(texts), texts);
  assert.deepEqual(userContent([]), []);
});

test('a tool call\'s arguments are read as JSON, and missing or blank ones are an empty object', () => {
  assert.deepEqual(parseToolArguments('{"city":"Paris","days":3}'), { city: 'Paris', days: 3 });
  assert.deepEqual(parseToolArguments(' {} '), {});
  for (const raw of [undefined, '', '   ', '\n\t']) {
    assert.deepEqual(parseToolArguments(raw), {}, JSON.stringify(raw));
  }
});

test('arguments that are not JSON are refused with a 400 that quotes their first 100 characters', () => {
  assert.throws(() => parseToolArguments('{city: Paris}'), badRequest(/^Tool call arguments are not JSON: \{city/));
  const long = `{${'x'.repeat(300)}`;
  assert.throws(() => parseToolArguments(long), (error: unknown) => {
    assert.ok(error instanceof WalletRequestError);
    assert.equal(error.message, `Tool call arguments are not JSON: ${long.slice(0, 100)}`);
    return true;
  });
});

test('a tool result is named after the earlier call it answers, and an unknown call id is refused', () => {
  const names = new Map([['call_1', 'search_books'], ['call_2', 'add_to_cart']]);
  assert.equal(toolNameOf(names, 'call_2'), 'add_to_cart');
  assert.throws(() => toolNameOf(names, 'call_9'), badRequest(/call_9, which no earlier tool call made/));
  assert.throws(() => toolNameOf(new Map(), 'call_1'), badRequest(/call_1/));
});

test('a PDF or a text file given as a data: URL becomes a file part, named attachment when it has no name', () => {
  assert.deepEqual(filePart(PDF_URL, 'paper.pdf'), { type: 'file', url: PDF_URL, name: 'paper.pdf' });
  assert.deepEqual(filePart(PDF_URL, undefined), { type: 'file', url: PDF_URL, name: 'attachment' });
  assert.deepEqual(filePart(PDF_URL, ''), { type: 'file', url: PDF_URL, name: 'attachment' });
  for (const mediaType of ['text/plain', 'text/markdown', 'text/csv', 'application/json']) {
    const url = `data:${mediaType};base64,${encodeBase64Text('a,b')}`;
    assert.deepEqual(filePart(url, 'notes'), { type: 'file', url, name: 'notes' }, mediaType);
  }
});

test('a file given by address or by id, or of a type the chat format does not carry, is refused', () => {
  const byAddress = badRequest(/^AI Wallet does not take files given by address or by id$/);
  assert.throws(() => filePart('https://example.com/paper.pdf', 'paper.pdf'), byAddress);
  assert.throws(() => filePart('http://example.com/paper.pdf', 'paper.pdf'), byAddress);
  assert.throws(() => filePart('file-abc123', 'paper.pdf'), byAddress);
  assert.throws(() => filePart(undefined, 'paper.pdf'), byAddress);
  assert.throws(() => filePart('', 'paper.pdf'), byAddress);
  const image = 'data:image/png;base64,iVBOR';
  assert.throws(() => filePart(image, 'photo.png'), badRequest(/does not take image\/png files/));
  const html = 'data:text/html;base64,PGI+';
  assert.throws(() => filePart(html, 'page.html'), badRequest(/does not take text\/html files/));
});
