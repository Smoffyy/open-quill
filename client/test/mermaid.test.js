import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fenceOpen } from '../src/lib/mermaid.js';

test('a fence still being written is open', () => {
  assert.equal(fenceOpen('```mermaid'), true);
  assert.equal(fenceOpen('```mermaid\nflowchart LR\n  A --> B'), true);
  assert.equal(fenceOpen('```mermaid\nflowchart LR\n  A --> B\n'), true);
  assert.equal(fenceOpen('````mermaid\nflowchart LR\n```'), true, 'a shorter run does not close a longer one');
  assert.equal(fenceOpen('~~~mermaid\nflowchart LR\n```'), true, 'backticks do not close tildes');
});

test('a closed fence is not open', () => {
  assert.equal(fenceOpen('```mermaid\nflowchart LR\n  A --> B\n```'), false);
  assert.equal(fenceOpen('```mermaid\r\nflowchart LR\r\n```\r\n'), false);
  assert.equal(fenceOpen('````mermaid\nflowchart LR\n`````'), false);
  assert.equal(fenceOpen('~~~mermaid\nflowchart LR\n~~~'), false);
  assert.equal(fenceOpen('  ```mermaid\n  flowchart LR\n  ```'), false, 'indented inside a list item');
  assert.equal(fenceOpen('> ```mermaid\n> flowchart LR\n> ```'), false, 'inside a quote');
});

test('anything that is not a fence is not open', () => {
  assert.equal(fenceOpen(''), false);
  assert.equal(fenceOpen(null), false);
  assert.equal(fenceOpen('    flowchart LR'), false);
});