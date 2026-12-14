import assert from 'node:assert/strict'
import test from 'node:test'
import { findNonPluralCountNouns } from './check-i18n-count-plural-lib.mjs'

const count = '{{count}}'
const counted = (...words) => [count, ...words].join(' ')

test('report every unsuffixed count noun with its full path and original value', () => {
  const labels = {
    countItems: `${count} items`,
    arranged: `Arranged ${count} shots on the timeline`,
    selectedCount: counted('shots', 'selected'),
    incomingImages: `${count} images`,
    copy: `${count} asset(s)`,
    settings: `${count} other setting(s)`,
    steps: counted('getting-started', 'steps', 'left'),
    panorama: `${count} panorama`,
    content: `${count} content item`,
    references: counted('missing', 'required', 'refs'),
    selection: `${count} selected keyframes`,
    additional: `${count} more reference links`,
    models: counted('3D', 'models'),
    unknown: `${count} newly added widgets`,
    multiple: `${count} ready, ${count} tries`,
  }
  assert.deepEqual(findNonPluralCountNouns({ panel: { labels } }),
    Object.entries(labels).map(([name, value]) => ({ key: `panel.labels.${name}`, value })))
})

test('skip plural forms only at the end of a leaf name', () => {
  const forms = { items_one: `${count} item`, items_other: `${count} items` }
  for (const suffix of ['zero', 'two', 'few', 'many']) forms[`items_${suffix}`] = forms.items_other
  assert.deepEqual(findNonPluralCountNouns(forms), [])
  assert.equal(findNonPluralCountNouns({ panel_one: { items_other_label: forms.items_other } }).length, 1)
})

test('numbers, units and standalone states need no noun inflection', () => {
  const labels = [
    count, `${count} / {{total}}`, `×${count}`, `+${count}`, `${count}%`, `Mode ${count}`,
    `${count}h`, `${count}s`, `${count}f`, `${count} {{unit}}`,
    ...[
      's', 'h', 'f', 'min', 'hr ago', 'sec', 'selected', 'running', 'failed', 'queued', 'done',
      'ready', 'missing', 'more', 'more, expand', 'total', 'blocked', 'waiting', 'configuring',
      'disabled', 'fetched', 'refunded', 'finalized', 'generating', 'pending', 'ignored', 'unfinished',
      'in use', 'not read', 'not connected', 'waiting for input', 'failed to save', 'still pending',
      'more waiting', 'in parallel', 'of {{total}}', 'ready to use',
    ].map((state) => `${count} ${state}`),
  ]
  assert.deepEqual(findNonPluralCountNouns({ labels }), [])
})
