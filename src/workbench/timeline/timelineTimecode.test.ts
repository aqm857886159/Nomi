import { expect, it } from 'vitest'
import { timelineTimecodePrecise } from './timelineTimecode'

it.each([
  [0, '0:00.00'], [102, '0:03.40'], [1, '0:00.03'], [1799, '0:59.97'], [1800, '1:00.00'], [5400, '3:00.00'], [-5, '0:00.00'],
])('%i 帧写成 %s', (frame, text) => expect(timelineTimecodePrecise(frame as number, 30)).toBe(text))

it('59.999 秒进位成一分钟，不写成 0:60.00', () => expect(timelineTimecodePrecise(59_999, 1000)).toBe('1:00.00'))
