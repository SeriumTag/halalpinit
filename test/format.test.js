// Blog post formatting (public/shared.js): simple marks become safe HTML; typed HTML stays text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPost, plainPost } from '../public/shared.js';

test('plain posts look exactly as before: paragraphs and line breaks', () => {
  assert.equal(formatPost('First line\nsecond line\n\nNext paragraph'), '<p>First line<br>second line</p>\n<p>Next paragraph</p>');
});

test('headings, lists, quotes, bold, italic and links', () => {
  assert.equal(formatPost('## The food\n### Sides'), '<h2>The food</h2>\n<h3>Sides</h3>');
  assert.equal(formatPost('- rice\n- tea'), '<ul><li>rice</li><li>tea</li></ul>');
  assert.equal(formatPost('1. first\n2. second'), '<ol><li>first</li><li>second</li></ol>');
  assert.equal(formatPost('> so good'), '<blockquote><p>so good</p></blockquote>');
  assert.equal(formatPost('**big** and *small*'), '<p><strong>big</strong> and <em>small</em></p>');
  assert.equal(formatPost('[menu](https://ex.com/a?b=1&c=2)'),
    '<p><a href="https://ex.com/a?b=1&amp;c=2" target="_blank" rel="noopener nofollow ugc">menu</a></p>');
});

test('typed HTML and script links never become HTML', () => {
  const out = formatPost('<script>alert(1)</script> <img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](https://a.com" onclick="x)');
  assert.ok(!/<script|<img|href="javascript|onclick="/i.test(out), out);
  assert.match(out, /&lt;script&gt;/);
});

test('excerpts drop the marks', () => {
  assert.equal(plainPost('## Hi\n**Bold** and [a link](https://x.com)\n- one\n> quote'), 'Hi Bold and a link one quote');
});
