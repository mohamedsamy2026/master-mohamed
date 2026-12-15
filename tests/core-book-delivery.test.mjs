import assert from 'node:assert/strict';
import test from 'node:test';
import { driveBookDestination, parseDriveBookLink } from '../src/utils/bookDelivery.js';

test('recognizes supported Drive file links and preserves the resource key', () => {
  assert.deepEqual(parseDriveBookLink('https://drive.google.com/file/d/SyntheticFile001/view?resourcekey=fixture-Key'),
    { fileId: 'SyntheticFile001', resourceKey: 'fixture-Key' });
  assert.deepEqual(parseDriveBookLink('https://drive.google.com/file/d/SyntheticFile002/preview'),
    { fileId: 'SyntheticFile002', resourceKey: null });
  assert.deepEqual(parseDriveBookLink('https://drive.google.com/uc?export=download&id=SyntheticFile003'),
    { fileId: 'SyntheticFile003', resourceKey: null });
});

test('rejects folders, custom hosts and insecure or malformed URLs', () => {
  for (const href of ['http://drive.google.com/file/d/SyntheticFile001/view',
    'https://drive.google.com.example.invalid/file/d/SyntheticFile001/view',
    'https://drive.google.com@another.invalid/file/d/SyntheticFile001/view',
    'https://drive.google.com/drive/folders/SyntheticFile001',
    'https://drive.google.com/open?id=SyntheticFolder001',
    'https://drive.google.com/uc?id=SyntheticFolder001',
    'https://drive.google.com/open?id=../invalid',
    'https://drive.google.com/file/d/SyntheticFile001/view?resourcekey=bad/key']) assert.equal(parseDriveBookLink(href), null, href);
});

test('download and fallback are direct Google URLs and reject untrusted identifiers', () => {
  const file = { fileId: 'SyntheticFile001', resourceKey: 'fixture-Key' };
  assert.equal(driveBookDestination(file), 'https://drive.google.com/uc?export=download&id=SyntheticFile001&resourcekey=fixture-Key');
  assert.equal(driveBookDestination(file, true), 'https://drive.google.com/file/d/SyntheticFile001/view?resourcekey=fixture-Key');
  assert.throws(() => driveBookDestination({ fileId: '../unsafe' }), /غير صالحة/);
});
