import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Regression: the Book Purchase URL must leave clearance below the fixed public navbar.
test('book purchase loading is in its own padded main below fixed navbar', () => {
  const src = read('src/Page/BookPurchase.jsx');
  const loadingBranch = src.match(/if \(isLoading \|\| book === undefined\) \{([\s\S]*?)\n  \}\n\n  if \(!book\)/)?.[1];
  assert.ok(loadingBranch, 'loading branch must exist');
  assert.match(loadingBranch, /<Navbar\s*\/>/);
  assert.match(loadingBranch, /<main\s+[\s\S]*?className="[^"]*\bpt-24\b[^"]*\blg:pt-28\b[^"]*"/);
  assert.match(loadingBranch, /<PageLoadState\s+[\s\S]*?loading\s+[\s\S]*?label="جاري تحميل بيانات شراء الكتاب\.\.\."/);
  assert.match(loadingBranch, /<Footer\s*\/>/);
  assert.doesNotMatch(loadingBranch, /<main[^>]*>\s*<Navbar/);
});

test('book purchase keeps the normal purchase workflow and skeleton component unchanged', () => {
  const src = read('src/Page/BookPurchase.jsx');
  assert.match(src, /createBookPurchaseRequest\(/);
  assert.match(src, /getPendingBookPurchaseRequest\(/);
  const pageLoad = read('src/Components/Shared/PageLoadState.jsx');
  assert.match(pageLoad, /animate-pulse/);
  assert.match(pageLoad, /\[0, 1, 2\]\.map/);
});

test('home anchors resolve safely while async sections load', () => {
  assert.doesNotMatch(read('src/Components/Navbar.jsx'), /publicSectionScroll/);
  assert.doesNotMatch(read('src/Components/Footer.jsx'), /publicSectionScroll/);
  const home=read('src/Page/Home.jsx');
  assert.match(home,/scrollToPublicSection\(hash/);
  assert.doesNotMatch(home,/querySelector\(window\.location\.hash\)/);
  assert.match(read('src/Components/Courses.jsx'), /id="courses"><PageLoadState/);
  assert.match(read('src/Components/Books/BooksSection.jsx'), /id="books"><PageLoadState/);
  assert.doesNotMatch(read('src/Components/Courses.jsx'), /min-h-\[75vh\] scroll-mt-24/);
  assert.doesNotMatch(read('src/Components/Books/BooksSection.jsx'), /min-h-\[75vh\] scroll-mt-24/);
});
