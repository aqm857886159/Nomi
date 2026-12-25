import { expect, it } from 'vitest'
import { parseTimelineTimecode, timelineTimecodePrecise } from './timelineTimecode'

it.each([
  [0, '0:00.00'], [102, '0:03.40'], [1, '0:00.03'], [1799, '0:59.97'], [1800, '1:00.00'], [5400, '3:00.00'], [-5, '0:00.00'],
])('%i 帧写成 %s', (frame, text) => expect(timelineTimecodePrecise(frame as number, 30)).toBe(text))

it('59.999 秒进位成一分钟，不写成 0:60.00', () => expect(timelineTimecodePrecise(59_999, 1000)).toBe('1:00.00'))

it('句子里只说到秒：12.6 秒还是第 12 秒，不进位', () => expect(timelineTimecodePrecise(378, 30, true)).toBe('0:12'))

it.each([
  ['0:00.50', 15], ['0.5', 15], ['.5', 15], ['2', 60], ['1:02', 1860], [' 0:03.40 ', 102], ['', null], ['半秒', null], ['-1', null], ['1:2:3', null],
])('敲「%s」读成 %s 帧', (text, frames) => expect(parseTimelineTimecode(text as string, 30)).toBe(frames))
